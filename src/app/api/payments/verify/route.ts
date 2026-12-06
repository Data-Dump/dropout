import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getRazorpayClient } from "@/lib/payments/razorpay";
import { normalizePaymentStatus, paiseToRupees } from "@/lib/utils";
import { getStaffSessionFromRequest } from "@/lib/auth/staff-session";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { isValidUuid, safeServerError } from "@/lib/security/sanitize";
import {
  createSupabasePaymentAdapter,
  fetchRazorpayOrderMetadataDefault,
  settleRazorpayPayment,
} from "@/lib/payments/reconcile";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Server-Side Payment Verification Endpoint for Razorpay
 *
 * Verifies settled state in Supabase (from webhooks) or queries Razorpay API directly.
 * Supports retry chains tracked in payments.raw_payload.razorpay_order_ids.
 */
export async function GET(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`payments-verify:${ip}`, 60, 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many payment status checks. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const url = new URL(req.url);
    const orderId = url.searchParams.get("orderId")?.trim() || "";
    const mtx = url.searchParams.get("mtx")?.trim() || "";

    if (!orderId && !mtx) {
      return NextResponse.json(
        { error: "orderId or mtx (merchantTransactionId) is required." },
        { status: 400 }
      );
    }

    // Prevent sequential DRP-YYYYMMDD-NNN order number enumeration by unauthenticated callers
    const session = getStaffSessionFromRequest(req);
    if (!session) {
      if (orderId && !isValidUuid(orderId)) {
        return NextResponse.json(
          { error: "Valid orderId UUID is required." },
          { status: 400 }
        );
      }
      if (!orderId && mtx && !mtx.startsWith("order_")) {
        return NextResponse.json(
          { error: "Valid payment reference is required." },
          { status: 400 }
        );
      }
    }

    const supabaseAdmin = getSupabaseAdminClient();
    const adapter = createSupabasePaymentAdapter(supabaseAdmin);

    const orderRecord = orderId && adapter ? await adapter.findOrderByIdOrNumber(orderId) : null;
    let paymentRecord = null;
    if (adapter) {
      if (mtx) {
        paymentRecord = await adapter.findPaymentByRazorpayOrderId(mtx);
      }
      if (!paymentRecord && orderRecord?.id) {
        paymentRecord = await adapter.findPaymentByOrderId(orderRecord.id);
      }
    }

    const resolvedOrder =
      orderRecord || (paymentRecord && adapter ? await adapter.findOrderByIdOrNumber(paymentRecord.order_id) : null);

    // 1. If already settled PAID in database (e.g. via webhook while customer phone was off), return immediately
    if (
      paymentRecord?.status?.toUpperCase() === "PAID" ||
      resolvedOrder?.payment_status?.toUpperCase() === "PAID"
    ) {
      if (adapter && resolvedOrder && paymentRecord?.status?.toUpperCase() !== "PAID") {
        await settleRazorpayPayment({
          adapter,
          source: "server_verify",
          event: "db_sync",
          razorpayOrderId: paymentRecord?.merchant_transaction_id || mtx || null,
          razorpayPaymentId: paymentRecord?.provider_reference_id || null,
          orderIdHints: [resolvedOrder.id],
          amountPaise: resolvedOrder.total_paise,
          currency: "INR",
        });
      }

      const amountPaise = paymentRecord?.amount_paise || resolvedOrder?.total_paise || 0;
      return NextResponse.json({
        verified: true,
        status: "PAID",
        orderId: resolvedOrder?.id || orderId,
        orderNumber: resolvedOrder?.order_number,
        merchantTransactionId: paymentRecord?.merchant_transaction_id,
        providerReferenceId: paymentRecord?.provider_reference_id,
        amountPaise,
        amountRupees: paiseToRupees(amountPaise),
        message: "Payment verified as settled.",
      });
    }

    // 2. Otherwise query Razorpay API directly across current & retry Razorpay Order IDs
    let razorpay;
    try {
      razorpay = getRazorpayClient();
    } catch {
      razorpay = null;
    }

    if (razorpay) {
      const candidateOrderIds = new Set<string>();
      if (mtx.startsWith("order_")) candidateOrderIds.add(mtx);
      if (paymentRecord?.merchant_transaction_id?.startsWith("order_")) {
        candidateOrderIds.add(paymentRecord.merchant_transaction_id);
      }
      const rawAttemptIds = (paymentRecord?.raw_payload as Record<string, unknown> | null)?.razorpay_order_ids;
      if (Array.isArray(rawAttemptIds)) {
        for (const id of rawAttemptIds) {
          if (typeof id === "string" && id.startsWith("order_")) {
            candidateOrderIds.add(id);
          }
        }
      }

      for (const rzpOrderId of Array.from(candidateOrderIds).slice(-5).reverse()) {
        try {
          const [paymentsRes, rzpOrder] = await Promise.all([
            razorpay.orders.fetchPayments(rzpOrderId),
            razorpay.orders.fetch(rzpOrderId).catch(() => null),
          ]);

          const capturedPayment = (paymentsRes?.items || []).find(
            (p: { status: string }) => p.status === "captured"
          );

          const isOrderPaid =
            (rzpOrder as { status?: string; amount_paid?: number; amount?: number } | null)?.status ===
              "paid" &&
            Number((rzpOrder as { amount_paid?: number } | null)?.amount_paid || 0) >=
              Number((rzpOrder as { amount?: number } | null)?.amount || 0);

          if (capturedPayment || isOrderPaid) {
            const paidAmountPaise = capturedPayment
              ? Number(capturedPayment.amount)
              : Number((rzpOrder as { amount_paid?: number })?.amount_paid || resolvedOrder?.total_paise || 0);

            if (adapter) {
              await settleRazorpayPayment({
                adapter,
                source: "server_verify",
                event: "razorpay.api.captured",
                razorpayOrderId: rzpOrderId,
                razorpayPaymentId: capturedPayment?.id || null,
                orderIdHints: [resolvedOrder?.id, orderId],
                amountPaise: paidAmountPaise,
                currency: capturedPayment?.currency || "INR",
                method: capturedPayment?.method || "upi",
                acquirerData:
                  (capturedPayment as { acquirer_data?: Record<string, unknown> } | undefined)
                    ?.acquirer_data || null,
                fetchRazorpayOrderMetadata: fetchRazorpayOrderMetadataDefault,
              });
            }

            return NextResponse.json({
              verified: true,
              status: "PAID",
              orderId: resolvedOrder?.id || orderId,
              orderNumber: resolvedOrder?.order_number,
              merchantTransactionId: rzpOrderId,
              providerReferenceId: capturedPayment?.id || null,
              amountPaise: paidAmountPaise,
              amountRupees: paiseToRupees(paidAmountPaise),
              message: "Razorpay payment verified as captured & settled.",
            });
          }
        } catch (fetchErr) {
          console.warn("Could not query Razorpay order payments:", fetchErr);
        }
      }

      // 3. Fallback scan of recent captured payments by notes.orderId (for orders where create-order didn't persist mtx)
      try {
        const recentPayments = await razorpay.payments.all({ count: 50 });
        const matched = (recentPayments?.items || []).find(
          (p: {
            notes?: Record<string, string>;
            status: string;
            id: string;
            order_id: string;
            amount: number | string;
          }) => {
            const noteOrdId = p.notes?.orderId || p.notes?.order_id;
            const isMatch =
              noteOrdId &&
              (noteOrdId === resolvedOrder?.id ||
                noteOrdId === resolvedOrder?.order_number ||
                noteOrdId === orderId);
            return isMatch && p.status === "captured";
          }
        );

        if (matched) {
          const matchedAmount = Number(matched.amount);
          if (adapter) {
            await settleRazorpayPayment({
              adapter,
              source: "server_verify",
              event: "razorpay.api.scan",
              razorpayOrderId: matched.order_id,
              razorpayPaymentId: matched.id,
              orderIdHints: [resolvedOrder?.id, orderId],
              amountPaise: matchedAmount,
              currency: matched.currency || "INR",
              method: matched.method || "upi",
              acquirerData:
                (matched as { acquirer_data?: Record<string, unknown> }).acquirer_data || null,
              fetchRazorpayOrderMetadata: fetchRazorpayOrderMetadataDefault,
            });
          }

          return NextResponse.json({
            verified: true,
            status: "PAID",
            orderId: resolvedOrder?.id || orderId,
            orderNumber: resolvedOrder?.order_number,
            merchantTransactionId: matched.order_id,
            providerReferenceId: matched.id,
            amountPaise: matchedAmount,
            amountRupees: paiseToRupees(matchedAmount),
            message: "Matched captured payment in Razorpay records.",
          });
        }
      } catch (recentErr) {
        console.warn("Could not query recent Razorpay payments:", recentErr);
      }
    }

    const currentDbStatus = normalizePaymentStatus(
      resolvedOrder?.payment_status || paymentRecord?.status || "PENDING"
    );

    return NextResponse.json({
      verified: false,
      status:
        currentDbStatus === "CANCELLED"
          ? "CANCELLED"
          : currentDbStatus === "FAILED"
          ? "FAILED"
          : "PENDING",
      merchantTransactionId: paymentRecord?.merchant_transaction_id || mtx || null,
      message:
        currentDbStatus === "CANCELLED"
          ? "Order has been cancelled."
          : currentDbStatus === "FAILED"
          ? "Last payment attempt failed. Please retry payment."
          : "Payment is pending confirmation from Razorpay.",
    });
  } catch (err: unknown) {
    console.error("Payment Verification Error:", err);
    return NextResponse.json(
      { error: safeServerError(err, "Verification route failure") },
      { status: 500 }
    );
  }
}
