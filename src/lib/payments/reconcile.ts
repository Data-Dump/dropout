import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getRazorpayClient } from "@/lib/payments/razorpay";

export interface ReconcileOrderRecord {
  id: string;
  order_number: string;
  total_paise: number;
  payment_method: string;
  payment_status: string;
}

export interface ReconcilePaymentRecord {
  id: string;
  order_id: string;
  amount_paise: number;
  status: string;
  provider?: string | null;
  merchant_transaction_id?: string | null;
  provider_reference_id?: string | null;
  raw_payload?: Record<string, unknown> | null;
  settled_at?: string | null;
  created_at?: string;
}

export interface PaymentStoreAdapter {
  findOrderByIdOrNumber(idOrNumber: string): Promise<ReconcileOrderRecord | null>;
  findPaymentByOrderId(orderId: string): Promise<ReconcilePaymentRecord | null>;
  findPaymentByRazorpayOrderId(razorpayOrderId: string): Promise<ReconcilePaymentRecord | null>;
  findPaymentByRazorpayPaymentId(razorpayPaymentId: string): Promise<ReconcilePaymentRecord | null>;
  insertPayment(data: {
    order_id: string;
    payment_method: string;
    amount_paise: number;
    status: string;
    provider: string;
    merchant_transaction_id?: string | null;
    provider_reference_id?: string | null;
    raw_payload?: Record<string, unknown>;
    settled_at?: string | null;
  }): Promise<ReconcilePaymentRecord | null>;
  updatePayment(
    paymentId: string,
    patch: Record<string, unknown>,
    options?: { preventIfAlreadyPaid?: boolean }
  ): Promise<void>;
  updateOrderPaymentStatus(
    orderId: string,
    patch: { payment_status: string; payment_method?: string; updated_at: string },
    options?: { preventIfAlreadyPaid?: boolean }
  ): Promise<void>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createSupabasePaymentAdapter(
  supabaseAdmin = getSupabaseAdminClient()
): PaymentStoreAdapter | null {
  if (!supabaseAdmin) return null;

  return {
    async findOrderByIdOrNumber(idOrNumber: string) {
      const cleaned = idOrNumber.trim();
      if (!cleaned) return null;
      const column = UUID_REGEX.test(cleaned) ? "id" : "order_number";
      const { data } = await supabaseAdmin
        .from("orders")
        .select("id, order_number, total_paise, payment_method, payment_status")
        .eq(column, cleaned)
        .maybeSingle();
      return (data as ReconcileOrderRecord | null) || null;
    },

    async findPaymentByOrderId(orderId: string) {
      const { data } = await supabaseAdmin
        .from("payments")
        .select(
          "id, order_id, amount_paise, status, provider, merchant_transaction_id, provider_reference_id, raw_payload, settled_at, created_at"
        )
        .eq("order_id", orderId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return (data as ReconcilePaymentRecord | null) || null;
    },

    async findPaymentByRazorpayOrderId(razorpayOrderId: string) {
      const { data: direct } = await supabaseAdmin
        .from("payments")
        .select(
          "id, order_id, amount_paise, status, provider, merchant_transaction_id, provider_reference_id, raw_payload, settled_at, created_at"
        )
        .eq("merchant_transaction_id", razorpayOrderId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (direct) return direct as ReconcilePaymentRecord;

      // Support delayed webhooks from superseded UPI retry attempts tracked in raw_payload.razorpay_order_ids
      const { data: retryMatched } = await supabaseAdmin
        .from("payments")
        .select(
          "id, order_id, amount_paise, status, provider, merchant_transaction_id, provider_reference_id, raw_payload, settled_at, created_at"
        )
        .contains("raw_payload", { razorpay_order_ids: [razorpayOrderId] })
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      return (retryMatched as ReconcilePaymentRecord | null) || null;
    },

    async findPaymentByRazorpayPaymentId(razorpayPaymentId: string) {
      const { data } = await supabaseAdmin
        .from("payments")
        .select(
          "id, order_id, amount_paise, status, provider, merchant_transaction_id, provider_reference_id, raw_payload, settled_at, created_at"
        )
        .eq("provider_reference_id", razorpayPaymentId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return (data as ReconcilePaymentRecord | null) || null;
    },

    async insertPayment(data) {
      const { data: inserted } = await supabaseAdmin
        .from("payments")
        .insert(data)
        .select(
          "id, order_id, amount_paise, status, provider, merchant_transaction_id, provider_reference_id, raw_payload, settled_at, created_at"
        )
        .maybeSingle();
      return (inserted as ReconcilePaymentRecord | null) || null;
    },

    async updatePayment(paymentId, patch, options) {
      let query = supabaseAdmin.from("payments").update(patch).eq("id", paymentId);
      if (options?.preventIfAlreadyPaid) {
        query = query.neq("status", "PAID").neq("status", "paid");
      }
      await query;
    },

    async updateOrderPaymentStatus(orderId, patch, options) {
      let query = supabaseAdmin.from("orders").update(patch).eq("id", orderId);
      if (options?.preventIfAlreadyPaid) {
        query = query.neq("payment_status", "PAID").neq("payment_status", "paid");
      }
      await query;
    },
  };
}

function asPayloadObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  return {};
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.filter((v): v is string => typeof v === "string" && v.length > 0);
}

function mergeUniqueStrings(existing: unknown, ...incoming: Array<string | null | undefined>): string[] {
  const set = new Set(asStringArray(existing));
  for (const item of incoming) {
    if (item && item.trim()) set.add(item.trim());
  }
  return Array.from(set);
}

export async function matchOrderAndPayment({
  adapter,
  orderIdHints = [],
  razorpayOrderId,
  razorpayPaymentId,
  fetchRazorpayOrderMetadata,
}: {
  adapter: PaymentStoreAdapter;
  orderIdHints?: Array<string | null | undefined>;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  fetchRazorpayOrderMetadata?: (rzpOrderId: string) => Promise<{
    receipt?: string | null;
    notes?: Record<string, string>;
  } | null>;
}): Promise<{ order: ReconcileOrderRecord | null; payment: ReconcilePaymentRecord | null }> {
  let order: ReconcileOrderRecord | null = null;
  let payment: ReconcilePaymentRecord | null = null;

  // 1. Direct lookup via orderId hints (notes.orderId, notes.orderNumber, receipt)
  for (const hint of orderIdHints) {
    if (!hint || !hint.trim()) continue;
    order = await adapter.findOrderByIdOrNumber(hint.trim());
    if (order) break;
  }

  // 2. Lookup by Razorpay Order ID in payments (current or retry array)
  if (razorpayOrderId) {
    payment = await adapter.findPaymentByRazorpayOrderId(razorpayOrderId);
    if (payment && !order) {
      order = await adapter.findOrderByIdOrNumber(payment.order_id);
    }
  }

  // 3. Lookup by Razorpay Payment ID in payments
  if (!payment && razorpayPaymentId) {
    payment = await adapter.findPaymentByRazorpayPaymentId(razorpayPaymentId);
    if (payment && !order) {
      order = await adapter.findOrderByIdOrNumber(payment.order_id);
    }
  }

  // 4. Load payment row if order was matched first
  if (order && !payment) {
    payment = await adapter.findPaymentByOrderId(order.id);
  }

  // 5. Fallback: query Razorpay Order metadata server-side to inspect receipt/notes
  if (!order && razorpayOrderId && razorpayOrderId.startsWith("order_") && fetchRazorpayOrderMetadata) {
    try {
      const remoteMeta = await fetchRazorpayOrderMetadata(razorpayOrderId);
      const remoteHints = [
        remoteMeta?.notes?.orderId,
        remoteMeta?.notes?.order_id,
        remoteMeta?.notes?.orderNumber,
        remoteMeta?.receipt,
      ];
      for (const hint of remoteHints) {
        if (!hint || !hint.trim()) continue;
        order = await adapter.findOrderByIdOrNumber(hint.trim());
        if (order) {
          payment = await adapter.findPaymentByOrderId(order.id);
          break;
        }
      }
    } catch {
      // Safe fallback ignore
    }
  }

  return { order, payment };
}

export async function recordRazorpayOrderAttempt({
  adapter,
  posOrderId,
  amountPaise,
  razorpayOrderId,
}: {
  adapter: PaymentStoreAdapter;
  posOrderId: string;
  amountPaise: number;
  razorpayOrderId: string;
}): Promise<void> {
  const existingPayment = await adapter.findPaymentByOrderId(posOrderId);
  const nowIso = new Date().toISOString();

  if (existingPayment) {
    // Guard against resetting an already PAID payment during race conditions
    if (existingPayment.status?.toUpperCase() === "PAID") {
      return;
    }

    const prevPayload = asPayloadObject(existingPayment.raw_payload);
    const orderIds = mergeUniqueStrings(
      prevPayload.razorpay_order_ids,
      existingPayment.merchant_transaction_id,
      razorpayOrderId
    );
    const prevAttempts = Array.isArray(prevPayload.attempts)
      ? (prevPayload.attempts as Array<Record<string, unknown>>).slice(-9)
      : [];

    await adapter.updatePayment(
      existingPayment.id,
      {
        merchant_transaction_id: razorpayOrderId,
        provider: "razorpay",
        payment_method: "upi_online",
        status: "PENDING",
        amount_paise: Math.round(amountPaise),
        raw_payload: {
          ...prevPayload,
          razorpay_order_ids: orderIds,
          latest_razorpay_order_id: razorpayOrderId,
          attempts: [
            ...prevAttempts,
            { razorpay_order_id: razorpayOrderId, amount_paise: Math.round(amountPaise), created_at: nowIso },
          ],
        },
        updated_at: nowIso,
      },
      { preventIfAlreadyPaid: true }
    );
  } else {
    await adapter.insertPayment({
      order_id: posOrderId,
      payment_method: "upi_online",
      amount_paise: Math.round(amountPaise),
      status: "PENDING",
      provider: "razorpay",
      merchant_transaction_id: razorpayOrderId,
      raw_payload: {
        razorpay_order_ids: [razorpayOrderId],
        latest_razorpay_order_id: razorpayOrderId,
        attempts: [
          { razorpay_order_id: razorpayOrderId, amount_paise: Math.round(amountPaise), created_at: nowIso },
        ],
      },
    });
  }
}

export interface SettlePaymentInput {
  adapter: PaymentStoreAdapter;
  source: "webhook" | "checkout_callback" | "server_verify";
  event?: string;
  eventId?: string | null;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  orderIdHints?: Array<string | null | undefined>;
  amountPaise?: number | null;
  currency?: string | null;
  method?: string | null;
  acquirerData?: Record<string, unknown> | null;
  bank?: string | null;
  wallet?: string | null;
  fetchRazorpayOrderMetadata?: (rzpOrderId: string) => Promise<{
    receipt?: string | null;
    notes?: Record<string, string>;
  } | null>;
}

export interface SettlePaymentResult {
  settled: boolean;
  outcome:
    | "settled"
    | "already_paid"
    | "deduplicated"
    | "order_not_found"
    | "amount_mismatch"
    | "currency_mismatch";
  orderId?: string;
  orderNumber?: string;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
}

export async function settleRazorpayPayment(input: SettlePaymentInput): Promise<SettlePaymentResult> {
  const { order, payment } = await matchOrderAndPayment({
    adapter: input.adapter,
    orderIdHints: input.orderIdHints,
    razorpayOrderId: input.razorpayOrderId,
    razorpayPaymentId: input.razorpayPaymentId,
    fetchRazorpayOrderMetadata: input.fetchRazorpayOrderMetadata,
  });

  if (!order && !payment) {
    return {
      settled: false,
      outcome: "order_not_found",
      razorpayOrderId: input.razorpayOrderId,
      razorpayPaymentId: input.razorpayPaymentId,
    };
  }

  const prevPayload = asPayloadObject(payment?.raw_payload);
  const processedEventIds = asStringArray(prevPayload.processed_event_ids);
  const dedupKey = input.eventId?.trim()
    ? `evt:${input.eventId.trim()}`
    : input.razorpayPaymentId?.trim() && input.event
    ? `${input.event}:${input.razorpayPaymentId.trim()}`
    : null;

  if (dedupKey && processedEventIds.includes(dedupKey)) {
    return {
      settled: true,
      outcome: "deduplicated",
      orderId: order?.id || payment?.order_id,
      orderNumber: order?.order_number,
      razorpayOrderId: input.razorpayOrderId || payment?.merchant_transaction_id,
      razorpayPaymentId: input.razorpayPaymentId || payment?.provider_reference_id,
    };
  }

  // Currency validation
  if (input.currency && input.currency.toUpperCase() !== "INR") {
    return {
      settled: false,
      outcome: "currency_mismatch",
      orderId: order?.id || payment?.order_id,
      orderNumber: order?.order_number,
      razorpayOrderId: input.razorpayOrderId,
      razorpayPaymentId: input.razorpayPaymentId,
    };
  }

  // Amount integrity validation (never mark PAID if paid amount is short)
  const expectedPaise = Number(order?.total_paise || payment?.amount_paise || 0);
  const receivedPaise = Number(input.amountPaise || 0);
  if (expectedPaise > 0 && receivedPaise > 0 && receivedPaise < expectedPaise) {
    return {
      settled: false,
      outcome: "amount_mismatch",
      orderId: order?.id || payment?.order_id,
      orderNumber: order?.order_number,
      razorpayOrderId: input.razorpayOrderId,
      razorpayPaymentId: input.razorpayPaymentId,
    };
  }

  const alreadyPaidInDb =
    order?.payment_status?.toUpperCase() === "PAID" &&
    payment?.status?.toUpperCase() === "PAID" &&
    (!input.razorpayPaymentId || payment?.provider_reference_id === input.razorpayPaymentId);

  const nowIso = new Date().toISOString();
  const nextProcessedEventIds = mergeUniqueStrings(processedEventIds, dedupKey).slice(-50);
  const nextOrderIds = mergeUniqueStrings(
    prevPayload.razorpay_order_ids,
    payment?.merchant_transaction_id,
    input.razorpayOrderId
  );

  // Sanitized transaction details (never store credentials or sensitive raw PII)
  const sanitizedDetails = {
    source: input.source,
    event: input.event || input.source,
    razorpay_order_id: input.razorpayOrderId || payment?.merchant_transaction_id || null,
    razorpay_payment_id: input.razorpayPaymentId || payment?.provider_reference_id || null,
    method: input.method || (prevPayload.transaction_details as Record<string, unknown> | undefined)?.method || null,
    bank: input.bank || null,
    wallet: input.wallet || null,
    rrn:
      (typeof input.acquirerData?.rrn === "string" && input.acquirerData.rrn) ||
      (typeof input.acquirerData?.upi_transaction_id === "string" && input.acquirerData.upi_transaction_id) ||
      null,
    amount_paise: receivedPaise || expectedPaise || null,
    currency: (input.currency || "INR").toUpperCase(),
    captured_at: nowIso,
  };

  const mergedPayload: Record<string, unknown> = {
    ...prevPayload,
    razorpay_order_ids: nextOrderIds,
    processed_event_ids: nextProcessedEventIds,
    transaction_details: sanitizedDetails,
    last_event: input.event || input.source,
  };

  if (alreadyPaidInDb) {
    // Persist deduplication key if new event arrived for already-settled payment
    if (payment?.id && dedupKey && !processedEventIds.includes(dedupKey)) {
      await adapterUpdateSafe(input.adapter, payment.id, {
        raw_payload: mergedPayload,
        updated_at: nowIso,
      });
    }
    return {
      settled: true,
      outcome: "already_paid",
      orderId: order?.id || payment?.order_id,
      orderNumber: order?.order_number,
      razorpayOrderId: input.razorpayOrderId || payment?.merchant_transaction_id,
      razorpayPaymentId: input.razorpayPaymentId || payment?.provider_reference_id,
    };
  }

  const targetOrderId = order?.id || payment?.order_id;

  if (targetOrderId) {
    await input.adapter.updateOrderPaymentStatus(targetOrderId, {
      payment_status: "PAID",
      payment_method: "upi_online",
      updated_at: nowIso,
    });
  }

  if (payment?.id) {
    await input.adapter.updatePayment(payment.id, {
      status: "PAID",
      provider: "razorpay",
      payment_method: "upi_online",
      merchant_transaction_id: input.razorpayOrderId || payment.merchant_transaction_id || null,
      provider_reference_id: input.razorpayPaymentId || payment.provider_reference_id || null,
      settled_at: payment.settled_at || nowIso,
      raw_payload: mergedPayload,
      updated_at: nowIso,
    });
  } else if (targetOrderId) {
    await input.adapter.insertPayment({
      order_id: targetOrderId,
      payment_method: "upi_online",
      amount_paise: receivedPaise || expectedPaise || 0,
      status: "PAID",
      provider: "razorpay",
      merchant_transaction_id: input.razorpayOrderId || null,
      provider_reference_id: input.razorpayPaymentId || null,
      settled_at: nowIso,
      raw_payload: mergedPayload,
    });
  }

  return {
    settled: true,
    outcome: "settled",
    orderId: targetOrderId,
    orderNumber: order?.order_number,
    razorpayOrderId: input.razorpayOrderId || payment?.merchant_transaction_id,
    razorpayPaymentId: input.razorpayPaymentId || payment?.provider_reference_id,
  };
}

async function adapterUpdateSafe(
  adapter: PaymentStoreAdapter,
  paymentId: string,
  patch: Record<string, unknown>
) {
  await adapter.updatePayment(paymentId, patch);
}

export interface FailurePaymentInput {
  adapter: PaymentStoreAdapter;
  source: "webhook" | "checkout_callback";
  eventId?: string | null;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  orderIdHints?: Array<string | null | undefined>;
  errorCode?: string | null;
  errorDescription?: string | null;
  errorReason?: string | null;
  errorStep?: string | null;
  fetchRazorpayOrderMetadata?: (rzpOrderId: string) => Promise<{
    receipt?: string | null;
    notes?: Record<string, string>;
  } | null>;
}

export interface FailurePaymentResult {
  recorded: boolean;
  outcome:
    | "marked_failed"
    | "ignored_already_paid"
    | "ignored_superseded_attempt"
    | "deduplicated"
    | "order_not_found";
  orderId?: string;
}

export async function recordRazorpayPaymentFailure(
  input: FailurePaymentInput
): Promise<FailurePaymentResult> {
  const { order, payment } = await matchOrderAndPayment({
    adapter: input.adapter,
    orderIdHints: input.orderIdHints,
    razorpayOrderId: input.razorpayOrderId,
    razorpayPaymentId: input.razorpayPaymentId,
    fetchRazorpayOrderMetadata: input.fetchRazorpayOrderMetadata,
  });

  if (!order && !payment) {
    return { recorded: false, outcome: "order_not_found" };
  }

  // CRITICAL: Never let a delayed failure event overwrite an already successful PAID order/payment
  if (
    order?.payment_status?.toUpperCase() === "PAID" ||
    payment?.status?.toUpperCase() === "PAID"
  ) {
    return {
      recorded: false,
      outcome: "ignored_already_paid",
      orderId: order?.id || payment?.order_id,
    };
  }

  const prevPayload = asPayloadObject(payment?.raw_payload);
  const processedEventIds = asStringArray(prevPayload.processed_event_ids);
  const dedupKey = input.eventId?.trim()
    ? `evt:${input.eventId.trim()}`
    : input.razorpayPaymentId?.trim()
    ? `payment.failed:${input.razorpayPaymentId.trim()}`
    : null;

  if (dedupKey && processedEventIds.includes(dedupKey)) {
    return {
      recorded: true,
      outcome: "deduplicated",
      orderId: order?.id || payment?.order_id,
    };
  }

  const nowIso = new Date().toISOString();
  const nextProcessedEventIds = mergeUniqueStrings(processedEventIds, dedupKey).slice(-50);
  const failedAttempts = Array.isArray(prevPayload.failed_attempts)
    ? (prevPayload.failed_attempts as Array<Record<string, unknown>>).slice(-9)
    : [];

  const failureEntry = {
    razorpay_order_id: input.razorpayOrderId || null,
    razorpay_payment_id: input.razorpayPaymentId || null,
    error_code: input.errorCode || null,
    error_description: input.errorDescription || null,
    error_reason: input.errorReason || null,
    error_step: input.errorStep || null,
    source: input.source,
    failed_at: nowIso,
  };

  const mergedPayload: Record<string, unknown> = {
    ...prevPayload,
    processed_event_ids: nextProcessedEventIds,
    last_failure: failureEntry,
    failed_attempts: [...failedAttempts, failureEntry],
    last_event: "payment.failed",
  };

  // If the user already initiated a newer retry attempt (different merchant_transaction_id),
  // log the stale failure without overwriting the active pending retry state.
  const isSupersededAttempt = Boolean(
    input.razorpayOrderId &&
      payment?.merchant_transaction_id &&
      payment.merchant_transaction_id !== input.razorpayOrderId &&
      payment.status?.toUpperCase() === "PENDING"
  );

  if (isSupersededAttempt) {
    if (payment?.id) {
      await input.adapter.updatePayment(
        payment.id,
        { raw_payload: mergedPayload, updated_at: nowIso },
        { preventIfAlreadyPaid: true }
      );
    }
    return {
      recorded: true,
      outcome: "ignored_superseded_attempt",
      orderId: order?.id || payment?.order_id,
    };
  }

  const targetOrderId = order?.id || payment?.order_id;
  if (targetOrderId) {
    await input.adapter.updateOrderPaymentStatus(
      targetOrderId,
      { payment_status: "FAILED", updated_at: nowIso },
      { preventIfAlreadyPaid: true }
    );
  }

  if (payment?.id) {
    await input.adapter.updatePayment(
      payment.id,
      {
        status: "FAILED",
        provider: "razorpay",
        provider_reference_id: input.razorpayPaymentId || payment.provider_reference_id || null,
        raw_payload: mergedPayload,
        updated_at: nowIso,
      },
      { preventIfAlreadyPaid: true }
    );
  }

  return {
    recorded: true,
    outcome: "marked_failed",
    orderId: targetOrderId,
  };
}

export async function fetchRazorpayOrderMetadataDefault(rzpOrderId: string) {
  try {
    const razorpay = getRazorpayClient();
    const rzpOrder = (await razorpay.orders.fetch(rzpOrderId)) as {
      receipt?: string;
      notes?: Record<string, string>;
    };
    return {
      receipt: rzpOrder?.receipt || null,
      notes: rzpOrder?.notes || {},
    };
  } catch {
    return null;
  }
}
