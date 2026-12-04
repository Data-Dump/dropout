import { type NextRequest, NextResponse } from "next/server";
import { verifyRazorpayWebhookSignature } from "@/lib/payments/razorpay";
import {
  createSupabasePaymentAdapter,
  fetchRazorpayOrderMetadataDefault,
  type PaymentStoreAdapter,
  recordRazorpayPaymentFailure,
  settleRazorpayPayment,
} from "@/lib/payments/reconcile";

interface RazorpayWebhookPayload {
  event?: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        currency?: string;
        status?: string;
        method?: string;
        bank?: string | null;
        wallet?: string | null;
        acquirer_data?: Record<string, unknown>;
        notes?: Record<string, string>;
        error_code?: string | null;
        error_description?: string | null;
        error_reason?: string | null;
        error_step?: string | null;
      };
    };
    order?: {
      entity?: {
        id?: string;
        receipt?: string;
        amount?: number;
        amount_paid?: number;
        currency?: string;
        status?: string;
        notes?: Record<string, string>;
      };
    };
  };
}

export interface WebhookDeps {
  adapter?: PaymentStoreAdapter | null;
  webhookSecret?: string;
  fetchRazorpayOrderMetadata?: typeof fetchRazorpayOrderMetadataDefault;
}

export async function handleRazorpayWebhook(
  req: NextRequest | Request,
  deps: WebhookDeps = {}
): Promise<NextResponse> {
  try {
    const webhookSecret = (deps.webhookSecret ?? process.env.RAZORPAY_WEBHOOK_SECRET ?? "").trim();
    if (!webhookSecret) {
      console.error("[Razorpay Webhook] RAZORPAY_WEBHOOK_SECRET is not configured on server");
      return NextResponse.json(
        { error: "Webhook secret is not configured" },
        { status: 500 }
      );
    }

    // 1. Read EXACT raw request body BEFORE JSON parsing for HMAC signature verification
    const rawBody = await req.text();
    const signature = req.headers.get("x-razorpay-signature");
    const eventId = req.headers.get("x-razorpay-event-id");

    if (!signature) {
      console.warn("[Razorpay Webhook] Rejected request: missing x-razorpay-signature header");
      return NextResponse.json({ error: "Missing webhook signature" }, { status: 401 });
    }

    const isSignatureValid = verifyRazorpayWebhookSignature({
      rawBody,
      signature,
      webhookSecret,
    });

    if (!isSignatureValid) {
      console.warn("[Razorpay Webhook] Rejected request: invalid HMAC signature", {
        eventId: eventId || "none",
      });
      return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
    }

    let body: RazorpayWebhookPayload;
    try {
      body = JSON.parse(rawBody) as RazorpayWebhookPayload;
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const event = (body.event || "").trim();
    const paymentEntity = body.payload?.payment?.entity;
    const orderEntity = body.payload?.order?.entity;

    const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id || null;
    const razorpayPaymentId = paymentEntity?.id || null;
    const orderIdHints = [
      paymentEntity?.notes?.orderId,
      paymentEntity?.notes?.order_id,
      paymentEntity?.notes?.orderNumber,
      orderEntity?.notes?.orderId,
      orderEntity?.notes?.order_id,
      orderEntity?.notes?.orderNumber,
      orderEntity?.receipt,
    ];

    const adapter =
      deps.adapter !== undefined ? deps.adapter : createSupabasePaymentAdapter();
    if (!adapter) {
      console.warn("[Razorpay Webhook] Database adapter unavailable; acknowledging safely.");
      return NextResponse.json({ received: true, event, offline: true }, { status: 200 });
    }

    const fetchMetadata = deps.fetchRazorpayOrderMetadata ?? fetchRazorpayOrderMetadataDefault;

    if (event === "payment.captured" || event === "order.paid") {
      // Wait for successful capture/paid amount
      const capturedAmountPaise =
        typeof paymentEntity?.amount === "number"
          ? paymentEntity.amount
          : typeof orderEntity?.amount_paid === "number" && orderEntity.amount_paid > 0
          ? orderEntity.amount_paid
          : typeof orderEntity?.amount === "number"
          ? orderEntity.amount
          : null;

      const result = await settleRazorpayPayment({
        adapter,
        source: "webhook",
        event,
        eventId,
        razorpayOrderId,
        razorpayPaymentId,
        orderIdHints,
        amountPaise: capturedAmountPaise,
        currency: paymentEntity?.currency || orderEntity?.currency || "INR",
        method: paymentEntity?.method || "upi",
        acquirerData: paymentEntity?.acquirer_data || null,
        bank: paymentEntity?.bank || null,
        wallet: paymentEntity?.wallet || null,
        fetchRazorpayOrderMetadata: fetchMetadata,
      });

      console.log("[Razorpay Webhook] Processed capture/paid event", {
        event,
        eventId: eventId || "none",
        outcome: result.outcome,
        orderId: result.orderId || "unmatched",
        razorpayOrderId: razorpayOrderId || "none",
        razorpayPaymentId: razorpayPaymentId || "none",
      });

      return NextResponse.json(
        {
          received: true,
          event,
          outcome: result.outcome,
          orderId: result.orderId || null,
        },
        { status: 200 }
      );
    }

    if (event === "payment.failed") {
      const failResult = await recordRazorpayPaymentFailure({
        adapter,
        source: "webhook",
        eventId,
        razorpayOrderId,
        razorpayPaymentId,
        orderIdHints,
        errorCode: paymentEntity?.error_code || null,
        errorDescription: paymentEntity?.error_description || null,
        errorReason: paymentEntity?.error_reason || null,
        errorStep: paymentEntity?.error_step || null,
        fetchRazorpayOrderMetadata: fetchMetadata,
      });

      console.log("[Razorpay Webhook] Processed failure event", {
        event,
        eventId: eventId || "none",
        outcome: failResult.outcome,
        orderId: failResult.orderId || "unmatched",
        razorpayOrderId: razorpayOrderId || "none",
        razorpayPaymentId: razorpayPaymentId || "none",
      });

      return NextResponse.json(
        {
          received: true,
          event,
          outcome: failResult.outcome,
          orderId: failResult.orderId || null,
        },
        { status: 200 }
      );
    }

    // Acknowledge other valid signed Razorpay events idempotently
    return NextResponse.json({ received: true, event, ignored: true }, { status: 200 });
  } catch (err) {
    const safeMsg = err instanceof Error ? err.message : "Unknown webhook error";
    console.error("[Razorpay Webhook] Processing error:", safeMsg);
    return NextResponse.json({ error: "Webhook processing error" }, { status: 500 });
  }
}
