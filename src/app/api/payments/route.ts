import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  getStaffSessionFromRequest,
  isDirectBrowserDocumentRequest,
  directBrowserBlockedResponse,
  verifyStaffCsrfOrigin,
} from "@/lib/auth/staff-session";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { isValidUuid, safeServerError } from "@/lib/security/sanitize";
import { normalizeOrderStatus, normalizePaymentStatus, paiseToRupees, TableNumber } from "@/lib/utils";
import { PaymentMethod, PaymentStatus } from "@/types";

export const dynamic = "force-dynamic";

export interface AdminPaymentItem {
  id: string;
  name: string;
  quantity: number;
  price: number;
  dietType?: string;
  specialInstructions?: string;
}

export interface AdminPaymentTransaction {
  id: string;
  orderId: string;
  orderNumber: string;
  tableNumber: TableNumber;
  customerName?: string;
  customerPhone?: string;
  paymentMethod: PaymentMethod;
  amountPaise: number;
  amount: number;
  status: PaymentStatus;
  provider: string;
  merchantTransactionId?: string;
  providerReferenceId?: string;
  settledAt?: string;
  createdAt: string;
  items?: AdminPaymentItem[];
}

export async function GET(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const session = getStaffSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (session.role !== "superadmin") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({
        payments: [],
        message: "Supabase not configured, running in local memory mode",
      });
    }

    const { searchParams } = new URL(req.url);
    const startDateParam = searchParams.get("startDate")?.trim() || "";
    const endDateParam = searchParams.get("endDate")?.trim() || "";
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

    let query = supabaseAdmin
      .from("payments")
      .select(`
        id,
        order_id,
        payment_method,
        amount_paise,
        status,
        provider,
        merchant_transaction_id,
        provider_reference_id,
        settled_at,
        created_at,
        orders (
          order_number,
          table_number,
          customer_name,
          customer_phone,
          status,
          payment_method,
          payment_status,
          order_items (
            id,
            item_name,
            unit_price_paise,
            quantity,
            diet_type,
            special_instructions
          )
        )
      `)
      .order("created_at", { ascending: false });

    if (dateRegex.test(startDateParam)) {
      query = query.gte("created_at", `${startDateParam}T00:00:00.000+05:30`);
    }
    if (dateRegex.test(endDateParam)) {
      query = query.lte("created_at", `${endDateParam}T23:59:59.999+05:30`);
    }

    const { data: paymentsData, error } = await query.limit(
      dateRegex.test(startDateParam) || dateRegex.test(endDateParam) ? 500 : 300
    );

    if (error) {
      console.error("Error querying payments history:", error);
      return NextResponse.json({ error: safeServerError(error, "Failed to query payments history") }, { status: 500 });
    }

    const formatted: AdminPaymentTransaction[] = (paymentsData || []).map((row) => {
      const rawOrd = row.orders;
      const ord = (Array.isArray(rawOrd) ? rawOrd[0] : rawOrd) as {
        order_number?: string;
        table_number?: string;
        customer_name?: string | null;
        customer_phone?: string | null;
        status?: string | null;
        payment_method?: string | null;
        payment_status?: string | null;
        order_items?: Array<{
          id: string;
          item_name: string;
          unit_price_paise: number;
          quantity: number;
          diet_type?: string;
          special_instructions?: string | null;
        }>;
      } || {};

      const items: AdminPaymentItem[] = (ord.order_items || []).map((it) => ({
        id: it.id,
        name: it.item_name,
        quantity: it.quantity,
        price: paiseToRupees(it.unit_price_paise),
        dietType: it.diet_type || "veg",
        specialInstructions: it.special_instructions || undefined,
      }));

      const ordStatus = ord.status ? normalizeOrderStatus(ord.status) : null;
      const ordPaymentStatus = ord.payment_status ? normalizePaymentStatus(ord.payment_status) : null;
      const paymentRowStatus = normalizePaymentStatus(row.status);
      const isSettledOrRefunded =
        ordPaymentStatus === "PAID" ||
        paymentRowStatus === "PAID" ||
        ordPaymentStatus === "REFUNDED" ||
        paymentRowStatus === "REFUNDED";

      const resolvedStatus: PaymentStatus =
        ordPaymentStatus === "PAID" || paymentRowStatus === "PAID"
          ? "PAID"
          : ordPaymentStatus === "REFUNDED" || paymentRowStatus === "REFUNDED"
          ? "REFUNDED"
          : ordStatus === "CANCELLED" && !isSettledOrRefunded
          ? "CANCELLED"
          : ordPaymentStatus === "CANCELLED" || paymentRowStatus === "CANCELLED"
          ? "CANCELLED"
          : paymentRowStatus;

      const resolvedPaymentMethod = (ord.payment_method || row.payment_method) as PaymentMethod;

      return {
        id: row.id,
        orderId: row.order_id,
        orderNumber: ord.order_number || "DRP-0000",
        tableNumber: (ord.table_number as TableNumber) || "Table 01",
        customerName: ord.customer_name || undefined,
        customerPhone: ord.customer_phone || undefined,
        paymentMethod: resolvedPaymentMethod,
        amountPaise: Number(row.amount_paise),
        amount: paiseToRupees(Number(row.amount_paise)),
        status: resolvedStatus,
        provider: resolvedPaymentMethod === "counter" ? "counter" : row.provider || "razorpay",
        merchantTransactionId: row.merchant_transaction_id || undefined,
        providerReferenceId: row.provider_reference_id || undefined,
        settledAt: row.settled_at || undefined,
        createdAt: row.created_at,
        items,
      };
    });

    return NextResponse.json({ payments: formatted });
  } catch (err: unknown) {
    console.error("Payments API Error:", err);
    return NextResponse.json({ error: safeServerError(err, "Failed to fetch payments history") }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const csrfErr = verifyStaffCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const session = getStaffSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (session.role !== "superadmin") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`payments-patch:${ip}`, 60, 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const body = await req.json();
    const { orderId, paymentId, status, paymentMethod } = body;

    if (!orderId && !paymentId) {
      return NextResponse.json({ error: "orderId or paymentId is required" }, { status: 400 });
    }

    const ALLOWED_PAYMENT_STATUSES = new Set(["PENDING", "PAID", "FAILED", "REFUNDED", "CANCELLED"]);
    if (status !== undefined) {
      const rawPayUpper = String(status).trim().toUpperCase();
      if (rawPayUpper !== "CANCELED" && !ALLOWED_PAYMENT_STATUSES.has(rawPayUpper)) {
        return NextResponse.json({ error: "Invalid payment status value." }, { status: 400 });
      }
    }

    const canonicalStatus = normalizePaymentStatus(status || "PAID");
    const normalizedPaymentMethod =
      paymentMethod === "counter" || paymentMethod === "upi_online" ? paymentMethod : null;
    const supabaseAdmin = getSupabaseAdminClient();

    if (supabaseAdmin) {
      const paymentUpdates: Record<string, unknown> = {
        status: canonicalStatus,
        settled_at: canonicalStatus === "PAID" ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      };
      if (normalizedPaymentMethod) {
        paymentUpdates.payment_method = normalizedPaymentMethod;
        paymentUpdates.provider = normalizedPaymentMethod === "counter" ? "counter" : "razorpay";
      }

      if (paymentId && isValidUuid(paymentId)) {
        await supabaseAdmin.from("payments").update(paymentUpdates).eq("id", paymentId.trim());
      }

      if (orderId) {
        const isUuid = isValidUuid(orderId);
        let foundOrderId = orderId;
        if (!isUuid) {
          const { data: ord } = await supabaseAdmin.from("orders").select("id").eq("order_number", orderId).maybeSingle();
          if (ord?.id) foundOrderId = ord.id;
        }

        if (isValidUuid(foundOrderId)) {
          await supabaseAdmin.from("payments").update(paymentUpdates).eq("order_id", foundOrderId);

          const orderUpdates: Record<string, unknown> = {
            payment_status: canonicalStatus,
            updated_at: new Date().toISOString(),
          };
          if (normalizedPaymentMethod) {
            orderUpdates.payment_method = normalizedPaymentMethod;
          }
          await supabaseAdmin.from("orders").update(orderUpdates).eq("id", foundOrderId);
        }
      }
    }

    return NextResponse.json({ success: true, status: canonicalStatus });
  } catch (err: unknown) {
    console.error("Payment PATCH error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const csrfErr = verifyStaffCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const session = getStaffSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (session.role !== "superadmin") {
      return NextResponse.json({ error: "Forbidden: SuperAdmin access required" }, { status: 403 });
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`payments-delete:${ip}`, 10, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });
    }

    // 1. Fetch all payment rows and their associated order IDs
    const { data: payments, error: selErr } = await supabaseAdmin.from("payments").select("id, order_id");
    if (selErr) {
      console.error("Error selecting payments for deletion:", selErr);
      return NextResponse.json({ error: safeServerError(selErr, "Failed to query payments") }, { status: 500 });
    }

    const paymentIds = (payments || []).map((p: { id: string }) => p.id);
    const paymentOrderIds = (payments || []).map((p: { order_id: string }) => p.order_id).filter(Boolean);

    // 2. Fetch all orders
    const { data: allOrders } = await supabaseAdmin.from("orders").select("id");
    const allOrderIds = Array.from(new Set([...paymentOrderIds, ...(allOrders || []).map((o: { id: string }) => o.id)]));

    let delPaymentErr = null;
    if (paymentIds.length > 0) {
      const { error } = await supabaseAdmin.from("payments").delete().in("id", paymentIds);
      delPaymentErr = error;
    }

    let delOrderErr = null;
    if (allOrderIds.length > 0) {
      await supabaseAdmin.from("order_items").delete().in("order_id", allOrderIds);
      const { error } = await supabaseAdmin.from("orders").delete().in("id", allOrderIds);
      delOrderErr = error;
    }

    // Reset table occupancy
    await supabaseAdmin
      .from("restaurant_tables")
      .update({ status: "available" })
      .not("id", "is", null);

    return NextResponse.json({
      success: true,
      foundPayments: paymentIds.length,
      foundOrders: allOrderIds.length,
      paymentError: delPaymentErr ? safeServerError(delPaymentErr, "Failed to purge payments") : null,
      orderError: delOrderErr ? safeServerError(delOrderErr, "Failed to purge orders") : null,
    });
  } catch (err: unknown) {
    console.error("Delete Payments Error:", err);
    return NextResponse.json({ error: safeServerError(err, "Failed to purge payments") }, { status: 500 });
  }
}
