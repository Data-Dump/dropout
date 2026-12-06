import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Order } from "../src/types/index.ts";
import {
  getOrderDateRangeForPreset,
  filterOrdersByIstDateRange,
  groupOrdersByIstDate,
} from "../src/lib/order-history-dates.ts";

function makeOrder(overrides: Partial<Order>): Order {
  return {
    id: "ord-1",
    orderNumber: "DRP-20261206-001",
    tableNumber: "Table 01",
    items: [],
    subtotal: 100,
    tax: 0,
    total: 100,
    status: "COMPLETED",
    paymentMethod: "upi_online",
    paymentStatus: "PAID",
    createdAt: "2026-12-06T12:00:00+05:30",
    updatedAt: "2026-12-06T12:00:00+05:30",
    ...overrides,
  };
}

describe("Completed History date-wise sorting & quick filters", () => {
  const nowMs = new Date("2026-12-06T18:00:00+05:30").getTime();

  const orders: Order[] = [
    makeOrder({ id: "old", total: 150, createdAt: "2026-11-28T14:00:00+05:30" }),
    makeOrder({ id: "yest-1", total: 220, createdAt: "2026-12-05T11:00:00+05:30" }),
    makeOrder({ id: "today-1", total: 180, createdAt: "2026-12-06T09:00:00+05:30" }),
    makeOrder({ id: "week-3", total: 310, createdAt: "2026-12-03T19:00:00+05:30" }),
    makeOrder({ id: "today-2", total: 240, createdAt: "2026-12-06T17:30:00+05:30" }),
  ];

  it("automatically sorts date sections newest-first (Today, Yesterday, older) and newest orders first", () => {
    const sections = groupOrdersByIstDate(orders, nowMs);

    assert.deepEqual(
      sections.map((s) => s.dateKey),
      ["2026-12-06", "2026-12-05", "2026-12-03", "2026-11-28"]
    );
    assert.equal(sections[0].label.startsWith("Today — "), true);
    assert.equal(sections[1].label.startsWith("Yesterday — "), true);
    assert.deepEqual(
      sections[0].orders.map((o) => o.id),
      ["today-2", "today-1"]
    );
    assert.equal(sections[0].paidAmount, 420);
  });

  it("filters accurately for today, yesterday, and last 7 days presets in IST", () => {
    const todayOrders = filterOrdersByIstDateRange(
      orders,
      getOrderDateRangeForPreset("today", undefined, nowMs)
    );
    assert.deepEqual(todayOrders.map((o) => o.id), ["today-1", "today-2"]);

    const yesterdayOrders = filterOrdersByIstDateRange(
      orders,
      getOrderDateRangeForPreset("yesterday", undefined, nowMs)
    );
    assert.deepEqual(yesterdayOrders.map((o) => o.id), ["yest-1"]);

    const weekOrders = filterOrdersByIstDateRange(
      orders,
      getOrderDateRangeForPreset("week", undefined, nowMs)
    );
    assert.deepEqual(
      weekOrders.map((o) => o.id),
      ["yest-1", "today-1", "week-3", "today-2"]
    );
  });
});
