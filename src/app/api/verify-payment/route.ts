import { NextRequest, NextResponse } from "next/server";
import { getRazorpayClient, verifyRazorpaySignature } from "@/lib/payments/razorpay";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { safeServerError } from "@/lib/security/sanitize";
import {
  createSupabasePaymentAdapter,
  fetchRazorpayOrderMetadataDefault,
  settleRazorpayPayment,
} from "@/lib/payments/reconcile";

export const dynamic = "force-dynamic";

interface VerifyPaymentRequest {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
  orderId?: string;
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`verify-payment:${ip}`, 30, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many verification requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const body = (await req.json()) as VerifyPaymentRequest;
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      orderId,
    } = body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Missing required payment parameters: razorpay_order_id, razorpay_payment_id, and razorpay_signature are required.",
        },
        { status: 400 }
      );
    }

    // 1. Verify HMAC-SHA256 checkout signature using server RAZORPAY_KEY_SECRET
    const isValid = verifyRazorpaySignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
    });

    if (!isValid) {
      console.warn(
        `[Razorpay Callback Verification Mismatch] rzpOrder=${razorpay_order_id} rzpPayment=${razorpay_payment_id}`
      );
      return NextResponse.json(
        {
          success: false,
          error: "Payment verification failed. Signature mismatch.",
        },
        { status: 400 }
      );
    }

    // 2. Fetch authoritative transaction details from Razorpay API if available (additional check)
    let amountPaise: number | null = null;
    let currency = "INR";
    let method: string | null = null;
    let bank: string | null = null;
    let wallet: string | null = null;
    let acquirerData: Record<string, unknown> | null = null;
    let noteOrderId: string | undefined;

    try {
      const razorpay = getRazorpayClient();
      const paymentEntity = (await razorpay.payments.fetch(razorpay_payment_id)) as {
        amount?: number | string;
        currency?: string;
        method?: string;
        bank?: string | null;
        wallet?: string | null;
        status?: string;
        acquirer_data?: Record<string, unknown>;
        notes?: Record<string, string>;
      };
      if (paymentEntity) {
        amountPaise = paymentEntity.amount ? Number(paymentEntity.amount) : null;
        currency = paymentEntity.currency || "INR";
        method = paymentEntity.method || null;
        bank = paymentEntity.bank || null;
        wallet = paymentEntity.wallet || null;
        acquirerData = paymentEntity.acquirer_data || null;
        noteOrderId = paymentEntity.notes?.orderId;
      }
    } catch {
      // Signature already verified cleanly above; proceed with callback reconciliation
    }

    // 3. Reconcile idempotently in database (no duplicate updates if webhook already settled)
    const supabaseAdmin = getSupabaseAdminClient();
    const adapter = createSupabasePaymentAdapter(supabaseAdmin);

    if (adapter) {
      const result = await settleRazorpayPayment({
        adapter,
        source: "checkout_callback",
        event: "checkout.verified",
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
        orderIdHints: [orderId, noteOrderId],
        amountPaise,
        currency,
        method,
        bank,
        wallet,
        acquirerData,
        fetchRazorpayOrderMetadata: fetchRazorpayOrderMetadataDefault,
      });

      if (result.outcome === "amount_mismatch" || result.outcome === "currency_mismatch") {
        return NextResponse.json(
          {
            success: false,
            error: "Payment amount or currency did not match the order total.",
          },
          { status: 400 }
        );
      }
    }

    return NextResponse.json({
      success: true,
      message: "Payment verified successfully",
      order_id: razorpay_order_id,
      payment_id: razorpay_payment_id,
    });
  } catch (error: unknown) {
    console.error("Error verifying Razorpay payment:", error);

    return NextResponse.json(
      {
        success: false,
        error: safeServerError(error, "Failed to verify payment"),
      },
      { status: 500 }
    );
  }
}
