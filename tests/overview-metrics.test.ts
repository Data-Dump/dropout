import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeOverviewPaymentMetrics } from "../src/lib/overview-metrics.ts";
import type { Order } from "../src/types/index.ts";

function makeOrder(overrides: Partial<Order>): Order {
  return {
    id: "ord-1",
    orderNumber: "DRP-20261206-001",
    tableNumber: "Table 01",
    items: [],
    subtotal: 100,
    tax: 0,
    total: 100,
    status: "NEW",
    paymentMethod: "upi_online",
    paymentStatus: "PAID",
    createdAt: "2026-12-06T12:00:00+05:30",
    updatedAt: "2026-12-06T12:00:00+05:30",
    ...overrides,
  };
}

describe("Overview daily payment counters match Payments settled totals", () => {
  it("counts only PAID orders in todaySales, upiTotal, and counterTotal and keeps PENDING separate", () => {
    const orders: Order[] = [
      makeOrder({ id: "1", total: 500, paymentMethod: "upi_online", paymentStatus: "PAID" }),
      makeOrder({ id: "2", total: 380, paymentMethod: "counter", paymentStatus: "PAID" }),
      makeOrder({ id: "3", total: 150, paymentMethod: "upi_online", paymentStatus: "PENDING" }),
      makeOrder({ id: "4", total: 120, paymentMethod: "counter", paymentStatus: "PENDING" }),
      makeOrder({ id: "5", total: 200, paymentMethod: "upi_online", paymentStatus: "FAILED" }),
      makeOrder({ id: "6", total: 90, paymentMethod: "counter", paymentStatus: "CANCELLED", status: "CANCELLED" }),
      makeOrder({ id: "7", total: 300, paymentMethod: "upi_online", paymentStatus: "PAID", createdAt: "2026-12-05T23:00:00+05:30" }),
    ];

    const metrics = computeOverviewPaymentMetrics(orders, "2026-12-06");

    assert.equal(metrics.todaySales, 880);
    assert.equal(metrics.paidTotal, 880);
    assert.equal(metrics.upiTotal, 500);
    assert.equal(metrics.counterTotal, 380);
    assert.equal(metrics.upiPendingTotal, 150);
    assert.equal(metrics.counterPendingTotal, 120);
    assert.equal(metrics.pendingPaymentTotal, 270);
    assert.equal(metrics.paidOrdersCount, 2);
    assert.equal(metrics.todayOrdersCount, 6);
  });
});
