import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { verifyRazorpaySignature, verifyRazorpayWebhookSignature } from "../src/lib/payments/razorpay.ts";
import { handleRazorpayWebhook } from "../src/lib/payments/razorpay-webhook-handler.ts";
import {
  type PaymentStoreAdapter,
  type ReconcileOrderRecord,
  type ReconcilePaymentRecord,
  recordRazorpayOrderAttempt,
  settleRazorpayPayment,
} from "../src/lib/payments/reconcile.ts";

class InMemoryPaymentAdapter implements PaymentStoreAdapter {
  orders = new Map<string, ReconcileOrderRecord>();
  payments = new Map<string, ReconcilePaymentRecord>();
  private seq = 1;

  seedOrder(order: ReconcileOrderRecord, payment?: Partial<ReconcilePaymentRecord>) {
    this.orders.set(order.id, { ...order });
    if (payment) {
      const id = payment.id || `pay_row_${this.seq++}`;
      this.payments.set(id, {
        id,
        order_id: order.id,
        amount_paise: order.total_paise,
        status: payment.status || "PENDING",
        provider: payment.provider ?? "razorpay",
        merchant_transaction_id: payment.merchant_transaction_id ?? null,
        provider_reference_id: payment.provider_reference_id ?? null,
        raw_payload: payment.raw_payload ?? {},
        settled_at: payment.settled_at ?? null,
        created_at: payment.created_at ?? new Date().toISOString(),
      });
    }
  }

  async findOrderByIdOrNumber(idOrNumber: string) {
    if (this.orders.has(idOrNumber)) return { ...this.orders.get(idOrNumber)! };
    for (const o of this.orders.values()) {
      if (o.order_number === idOrNumber) return { ...o };
    }
    return null;
  }

  async findPaymentByOrderId(orderId: string) {
    const matches = Array.from(this.payments.values()).filter((p) => p.order_id === orderId);
    if (matches.length === 0) return null;
    matches.sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
    return { ...matches[0] };
  }

  async findPaymentByRazorpayOrderId(razorpayOrderId: string) {
    for (const p of this.payments.values()) {
      if (p.merchant_transaction_id === razorpayOrderId) return { ...p };
      const orderIds = (p.raw_payload as Record<string, unknown> | null)?.razorpay_order_ids;
      if (Array.isArray(orderIds) && orderIds.includes(razorpayOrderId)) {
        return { ...p };
      }
    }
    return null;
  }

  async findPaymentByRazorpayPaymentId(razorpayPaymentId: string) {
    for (const p of this.payments.values()) {
      if (p.provider_reference_id === razorpayPaymentId) return { ...p };
    }
    return null;
  }

  async insertPayment(data: Parameters<PaymentStoreAdapter["insertPayment"]>[0]) {
    const id = `pay_row_${this.seq++}`;
    const row: ReconcilePaymentRecord = {
      id,
      order_id: data.order_id,
      amount_paise: data.amount_paise,
      status: data.status,
      provider: data.provider,
      merchant_transaction_id: data.merchant_transaction_id ?? null,
      provider_reference_id: data.provider_reference_id ?? null,
      raw_payload: data.raw_payload ?? {},
      settled_at: data.settled_at ?? null,
      created_at: new Date().toISOString(),
    };
    this.payments.set(id, row);
    return { ...row };
  }

  async updatePayment(
    paymentId: string,
    patch: Record<string, unknown>,
    options?: { preventIfAlreadyPaid?: boolean }
  ) {
    const existing = this.payments.get(paymentId);
    if (!existing) return;
    if (options?.preventIfAlreadyPaid && existing.status.toUpperCase() === "PAID") return;
    this.payments.set(paymentId, {
      ...existing,
      ...patch,
    } as ReconcilePaymentRecord);
  }

  async updateOrderPaymentStatus(
    orderId: string,
    patch: { payment_status: string; payment_method?: string; updated_at: string },
    options?: { preventIfAlreadyPaid?: boolean }
  ) {
    const existing = this.orders.get(orderId);
    if (!existing) return;
    if (options?.preventIfAlreadyPaid && existing.payment_status.toUpperCase() === "PAID") return;
    this.orders.set(orderId, {
      ...existing,
      payment_status: patch.payment_status,
      payment_method: patch.payment_method || existing.payment_method,
    });
  }
}

const TEST_WEBHOOK_SECRET = "whsec_test_dropout_987654321";

function buildSignedWebhookRequest(
  payload: Record<string, unknown>,
  options: { secret?: string; eventId?: string; overrideSignature?: string } = {}
) {
  const rawBody = JSON.stringify(payload);
  const sig =
    options.overrideSignature ??
    crypto
      .createHmac("sha256", options.secret ?? TEST_WEBHOOK_SECRET)
      .update(rawBody)
      .digest("hex");

  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-razorpay-signature": sig,
  };
  if (options.eventId) {
    headers["x-razorpay-event-id"] = options.eventId;
  }

  return new NextRequest("https://pos.dropoutcafe.in/api/razorpay/webhook", {
    method: "POST",
    headers,
    body: rawBody,
  });
}

describe("Razorpay UPI Webhook & Reconciliation scenarios (1-6)", () => {
  it("Rejects missing or invalid webhook signatures cleanly", async () => {
    const adapter = new InMemoryPaymentAdapter();
    adapter.seedOrder(
      {
        id: "11111111-1111-1111-1111-111111111111",
        order_number: "DRP-20261204-001",
        total_paise: 25000,
        payment_method: "upi_online",
        payment_status: "PENDING",
      },
      { merchant_transaction_id: "order_rzp_bad_1" }
    );

    const badReq = buildSignedWebhookRequest(
      {
        event: "payment.captured",
        payload: { payment: { entity: { id: "pay_1", order_id: "order_rzp_bad_1", amount: 25000 } } },
      },
      { overrideSignature: "0".repeat(64) }
    );

    const res = await handleRazorpayWebhook(badReq, {
      adapter,
      webhookSecret: TEST_WEBHOOK_SECRET,
    });
    assert.equal(res.status, 401);
    const ord = await adapter.findOrderByIdOrNumber("11111111-1111-1111-1111-111111111111");
    assert.equal(ord?.payment_status, "PENDING");

    assert.equal(
      verifyRazorpayWebhookSignature({
        rawBody: '{"a":1}',
        signature: "tampered",
        webhookSecret: TEST_WEBHOOK_SECRET,
      }),
      false
    );
  });

  it("Scenario 1 & 6: Checkout callback + duplicate/secondary webhook delivery remain idempotent", async () => {
    process.env.RAZORPAY_KEY_SECRET = "rzp_secret_unit_test_only";
    const adapter = new InMemoryPaymentAdapter();
    const posId = "22222222-2222-2222-2222-222222222222";
    adapter.seedOrder(
      {
        id: posId,
        order_number: "DRP-20261204-002",
        total_paise: 18000,
        payment_method: "upi_online",
        payment_status: "PENDING",
      },
      { merchant_transaction_id: "order_rzp_cb_1" }
    );

    const clientSig = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update("order_rzp_cb_1|pay_rzp_cb_1")
      .digest("hex");

    assert.equal(
      verifyRazorpaySignature({
        orderId: "order_rzp_cb_1",
        paymentId: "pay_rzp_cb_1",
        signature: clientSig,
      }),
      true
    );

    const cbResult = await settleRazorpayPayment({
      adapter,
      source: "checkout_callback",
      event: "checkout.verified",
      razorpayOrderId: "order_rzp_cb_1",
      razorpayPaymentId: "pay_rzp_cb_1",
      orderIdHints: [posId],
      amountPaise: 18000,
      currency: "INR",
      method: "upi",
    });
    assert.equal(cbResult.settled, true);
    assert.equal(cbResult.outcome, "settled");

    // Duplicate webhook event delivery arrives right after
    const webhookPayload = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_rzp_cb_1",
            order_id: "order_rzp_cb_1",
            amount: 18000,
            currency: "INR",
            method: "upi",
            acquirer_data: { rrn: "412345678901" },
          },
        },
      },
    };

    const req1 = buildSignedWebhookRequest(webhookPayload, { eventId: "evt_dup_1" });
    const res1 = await handleRazorpayWebhook(req1, { adapter, webhookSecret: TEST_WEBHOOK_SECRET });
    assert.equal(res1.status, 200);
    const json1 = await res1.json();
    assert.equal(json1.outcome, "already_paid");

    // Exact same eventId re-delivered a second time -> deduplicated
    const req2 = buildSignedWebhookRequest(webhookPayload, { eventId: "evt_dup_1" });
    const res2 = await handleRazorpayWebhook(req2, { adapter, webhookSecret: TEST_WEBHOOK_SECRET });
    assert.equal(res2.status, 200);
    const json2 = await res2.json();
    assert.equal(json2.outcome, "deduplicated");
  });

  it("Scenario 2 & 3: Customer switches off phone or closes browser after UPI payment -> webhook marks PAID", async () => {
    const adapter = new InMemoryPaymentAdapter();
    const posId = "33333333-3333-3333-3333-333333333333";
    adapter.seedOrder(
      {
        id: posId,
        order_number: "DRP-20261204-003",
        total_paise: 32000,
        payment_method: "upi_online",
        payment_status: "PENDING",
      },
      { merchant_transaction_id: "order_rzp_phoneoff" }
    );

    const req = buildSignedWebhookRequest(
      {
        event: "order.paid",
        payload: {
          payment: {
            entity: {
              id: "pay_rzp_phoneoff",
              order_id: "order_rzp_phoneoff",
              amount: 32000,
              currency: "INR",
              method: "upi",
              acquirer_data: { upi_transaction_id: "UPI49887766" },
            },
          },
          order: {
            entity: {
              id: "order_rzp_phoneoff",
              amount: 32000,
              amount_paid: 32000,
              currency: "INR",
              notes: { orderId: posId },
            },
          },
        },
      },
      { eventId: "evt_phoneoff_1" }
    );

    const res = await handleRazorpayWebhook(req, { adapter, webhookSecret: TEST_WEBHOOK_SECRET });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.outcome, "settled");

    const updatedOrder = await adapter.findOrderByIdOrNumber(posId);
    const updatedPayment = await adapter.findPaymentByOrderId(posId);
    assert.equal(updatedOrder?.payment_status, "PAID");
    assert.equal(updatedPayment?.status, "PAID");
    assert.equal(updatedPayment?.provider_reference_id, "pay_rzp_phoneoff");
  });

  it("Scenario 4 & 5: Failed attempt, UPI retry succeeds, and delayed failure NEVER overwrites PAID", async () => {
    const adapter = new InMemoryPaymentAdapter();
    const posId = "44444444-4444-4444-4444-444444444444";
    adapter.seedOrder(
      {
        id: posId,
        order_number: "DRP-20261204-004",
        total_paise: 15000,
        payment_method: "upi_online",
        payment_status: "PENDING",
      },
      {}
    );

    await recordRazorpayOrderAttempt({
      adapter,
      posOrderId: posId,
      amountPaise: 15000,
      razorpayOrderId: "order_attempt_1",
    });

    // Attempt 1 fails
    const failReq1 = buildSignedWebhookRequest(
      {
        event: "payment.failed",
        payload: {
          payment: {
            entity: {
              id: "pay_fail_1",
              order_id: "order_attempt_1",
              error_code: "BAD_REQUEST_ERROR",
              error_description: "Payment declined by UPI app",
              error_reason: "payment_declined",
              error_step: "payment_authentication",
            },
          },
        },
      },
      { eventId: "evt_fail_1" }
    );
    const failRes1 = await handleRazorpayWebhook(failReq1, {
      adapter,
      webhookSecret: TEST_WEBHOOK_SECRET,
    });
    assert.equal(failRes1.status, 200);
    assert.equal((await adapter.findOrderByIdOrNumber(posId))?.payment_status, "FAILED");

    // Customer clicks retry -> Attempt 2 created
    await recordRazorpayOrderAttempt({
      adapter,
      posOrderId: posId,
      amountPaise: 15000,
      razorpayOrderId: "order_attempt_2",
    });

    // Delayed capture arrives even for Attempt 1 (or Attempt 2) -> resolves via razorpay_order_ids & marks PAID!
    const delayedCaptureReq = buildSignedWebhookRequest(
      {
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_success_2",
              order_id: "order_attempt_1",
              amount: 15000,
              currency: "INR",
              method: "upi",
            },
          },
        },
      },
      { eventId: "evt_cap_delayed_1" }
    );
    const capRes = await handleRazorpayWebhook(delayedCaptureReq, {
      adapter,
      webhookSecret: TEST_WEBHOOK_SECRET,
    });
    assert.equal(capRes.status, 200);
    assert.equal((await adapter.findOrderByIdOrNumber(posId))?.payment_status, "PAID");

    // Delayed payment.failed arrives AFTER PAID -> MUST NEVER overwrite PAID!
    const delayedFailReq = buildSignedWebhookRequest(
      {
        event: "payment.failed",
        payload: {
          payment: {
            entity: {
              id: "pay_fail_late",
              order_id: "order_attempt_2",
              error_description: "Delayed failure notification",
            },
          },
        },
      },
      { eventId: "evt_fail_late" }
    );
    const delayedFailRes = await handleRazorpayWebhook(delayedFailReq, {
      adapter,
      webhookSecret: TEST_WEBHOOK_SECRET,
    });
    const delayedFailJson = await delayedFailRes.json();
    assert.equal(delayedFailRes.status, 200);
    assert.equal(delayedFailJson.outcome, "ignored_already_paid");
    assert.equal((await adapter.findOrderByIdOrNumber(posId))?.payment_status, "PAID");
    assert.equal((await adapter.findPaymentByOrderId(posId))?.status, "PAID");
  });

  it("Rejects underpaid webhook amount mismatch safely", async () => {
    const adapter = new InMemoryPaymentAdapter();
    const posId = "55555555-5555-5555-5555-555555555555";
    adapter.seedOrder(
      {
        id: posId,
        order_number: "DRP-20261204-005",
        total_paise: 50000,
        payment_method: "upi_online",
        payment_status: "PENDING",
      },
      { merchant_transaction_id: "order_mismatch_1" }
    );

    const req = buildSignedWebhookRequest(
      {
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_short_1",
              order_id: "order_mismatch_1",
              amount: 100, // tampered ₹1 instead of ₹500
              currency: "INR",
            },
          },
        },
      },
      { eventId: "evt_short_1" }
    );
    const res = await handleRazorpayWebhook(req, { adapter, webhookSecret: TEST_WEBHOOK_SECRET });
    const body = await res.json();
    assert.equal(body.outcome, "amount_mismatch");
    assert.equal((await adapter.findOrderByIdOrNumber(posId))?.payment_status, "PENDING");
  });
});
