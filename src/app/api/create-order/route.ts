import { NextRequest, NextResponse } from "next/server";
import { getRazorpayClient } from "@/lib/payments/razorpay";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { isValidUuid, safeServerError, sanitizeText } from "@/lib/security/sanitize";
import {
  createSupabasePaymentAdapter,
  recordRazorpayOrderAttempt,
  settleRazorpayPayment,
} from "@/lib/payments/reconcile";

export const dynamic = "force-dynamic";

interface CreateOrderRequest {
  amount?: number;
  amountPaise?: number;
  currency?: string;
  receipt?: string;
  orderId?: string;
  notes?: Record<string, string>;
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`create-order:${ip}`, 20, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many payment requests. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const body = (await req.json()) as CreateOrderRequest;

    // Amount can be provided only in offline fallback when Supabase is not configured
    const rawAmount = body.amount !== undefined ? body.amount : body.amountPaise;
    let amount = Number(rawAmount);

    // Initialize Razorpay Client early so we can check prior unpaid/paid attempts before issuing retries
    let razorpay;
    try {
      razorpay = getRazorpayClient();
    } catch (authErr) {
      const msg =
        authErr instanceof Error
          ? authErr.message
          : "Razorpay credentials are missing on server.";
      console.error("Razorpay Authentication Configuration Error:", msg);
      return NextResponse.json(
        { error: safeServerError(authErr, "Online payment gateway is temporarily unavailable.") },
        { status: 503 }
      );
    }

    // Server-authoritative amount verification & duplicate payment guard against Supabase order
    const supabaseAdmin = getSupabaseAdminClient();
    const adapter = createSupabasePaymentAdapter(supabaseAdmin);
    let targetOrderId = "";
    let targetOrderNumber = "";

    if (adapter) {
      const requestedOrderId = typeof body.orderId === "string" ? body.orderId.trim() : "";
      if (!requestedOrderId) {
        return NextResponse.json(
          { error: "orderId is required to initiate online payment." },
          { status: 400 }
        );
      }

      const existingOrder = isValidUuid(requestedOrderId)
        ? await adapter.findOrderByIdOrNumber(requestedOrderId)
        : await adapter.findOrderByIdOrNumber(requestedOrderId);

      if (!existingOrder) {
        return NextResponse.json(
          { error: "Order not found. Please place the order before paying." },
          { status: 404 }
        );
      }

      targetOrderId = existingOrder.id;
      targetOrderNumber = existingOrder.order_number;
      const existingPayment = await adapter.findPaymentByOrderId(existingOrder.id);

      if (
        String(existingOrder.payment_status || "").toUpperCase() === "PAID" ||
        String(existingPayment?.status || "").toUpperCase() === "PAID"
      ) {
        if (String(existingOrder.payment_status || "").toUpperCase() !== "PAID") {
          await settleRazorpayPayment({
            adapter,
            source: "server_verify",
            event: "pre_create_sync",
            razorpayOrderId: existingPayment?.merchant_transaction_id,
            razorpayPaymentId: existingPayment?.provider_reference_id,
            orderIdHints: [existingOrder.id],
            amountPaise: existingOrder.total_paise,
            currency: "INR",
          });
        }
        return NextResponse.json(
          { error: "Order has already been paid.", alreadyPaid: true },
          { status: 400 }
        );
      }

      // Before issuing a retry Razorpay order, verify if a previous attempt actually captured at Razorpay
      const priorOrderIds = new Set<string>();
      if (existingPayment?.merchant_transaction_id?.startsWith("order_")) {
        priorOrderIds.add(existingPayment.merchant_transaction_id);
      }
      const rawList = (existingPayment?.raw_payload as Record<string, unknown> | null)?.razorpay_order_ids;
      if (Array.isArray(rawList)) {
        for (const id of rawList) {
          if (typeof id === "string" && id.startsWith("order_")) priorOrderIds.add(id);
        }
      }

      for (const prevRzpOrderId of Array.from(priorOrderIds).slice(-3)) {
        try {
          const prevPayments = await razorpay.orders.fetchPayments(prevRzpOrderId);
          const captured = (prevPayments?.items || []).find(
            (p: { status: string }) => p.status === "captured"
          );
          if (captured) {
            await settleRazorpayPayment({
              adapter,
              source: "server_verify",
              event: "pre_create_reconcile",
              razorpayOrderId: prevRzpOrderId,
              razorpayPaymentId: captured.id,
              orderIdHints: [existingOrder.id],
              amountPaise: Number(captured.amount),
              currency: captured.currency || "INR",
              method: captured.method || "upi",
              acquirerData: (captured as { acquirer_data?: Record<string, unknown> }).acquirer_data || null,
            });
            return NextResponse.json(
              { error: "Order has already been paid.", alreadyPaid: true },
              { status: 400 }
            );
          }
        } catch {
          // Continue creating fresh retry order if previous order check is unavailable
        }
      }

      amount = Number(existingOrder.total_paise);
    } else if (typeof body.orderId === "string") {
      targetOrderId = sanitizeText(body.orderId, 80);
    }

    // Minimum amount check: 100 paise (₹1.00)
    if (!amount || !Number.isFinite(amount) || amount < 100) {
      return NextResponse.json(
        {
          error: "Invalid amount. Minimum amount required by Razorpay is 100 paise (₹1.00).",
        },
        { status: 400 }
      );
    }

    const currency = (body.currency || "INR").trim().toUpperCase();
    if (currency !== "INR") {
      return NextResponse.json(
        { error: "Unsupported currency. Only INR is accepted." },
        { status: 400 }
      );
    }

    const receipt = sanitizeText(body.receipt || targetOrderNumber || targetOrderId || `rcpt_${Date.now()}`, 40);
    const sanitizedNotes: Record<string, string> = {};
    if (body.notes && typeof body.notes === "object") {
      for (const [k, v] of Object.entries(body.notes).slice(0, 5)) {
        if (k === "orderId" || k === "order_id" || k === "orderNumber") continue;
        const cleanK = sanitizeText(k, 40);
        const cleanV = sanitizeText(v, 120);
        if (cleanK && cleanV) sanitizedNotes[cleanK] = cleanV;
      }
    }

    const options = {
      amount: Math.round(amount),
      currency,
      receipt,
      notes: {
        ...sanitizedNotes,
        orderId: targetOrderId,
        orderNumber: targetOrderNumber,
      },
    };

    const razorpayOrder = await razorpay.orders.create(options);

    if (targetOrderId && adapter) {
      try {
        await recordRazorpayOrderAttempt({
          adapter,
          posOrderId: targetOrderId,
          amountPaise: Math.round(amount),
          razorpayOrderId: razorpayOrder.id,
        });
      } catch (dbErr) {
        console.warn("Could not log Razorpay order attempt to Supabase payments table:", dbErr);
      }
    }

    const serverKeyId = (process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "").trim();

    return NextResponse.json({
      success: true,
      order_id: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
      receipt: razorpayOrder.receipt,
      key_id: serverKeyId,
    });
  } catch (error: unknown) {
    console.error("Error creating Razorpay order:", error);

    const statusCode = (error as { statusCode?: number })?.statusCode === 401 ? 401 : 500;

    return NextResponse.json(
      {
        error:
          statusCode === 401
            ? "Razorpay authentication failed. Please check server credentials."
            : safeServerError(error, "Failed to create Razorpay order"),
      },
      { status: statusCode }
    );
  }
}
