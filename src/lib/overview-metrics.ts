import type { Order } from "@/types";
import { getIstDateKey, normalizeOrderStatus, normalizePaymentStatus } from "@/lib/utils";

export interface OverviewPaymentMetrics {
  todaySales: number;
  todayOrdersCount: number;
  paidOrdersCount: number;
  completedOrders: number;
  upiTotal: number;
  counterTotal: number;
  upiPendingTotal: number;
  counterPendingTotal: number;
  paidTotal: number;
  pendingPaymentTotal: number;
}

/**
 * Computes Today's IST overview KPIs and payment channel totals using settled (PAID)
 * transactions so Overview counters match the Payments ledger for both UPI and Counter.
 */
export function computeOverviewPaymentMetrics(
  orders: Order[],
  todayIstKey: string = getIstDateKey()
): OverviewPaymentMetrics {
  const todaysOrders = orders.filter((o) => getIstDateKey(o.createdAt) === todayIstKey);
  const validTodayOrders = todaysOrders.filter(
    (o) => normalizeOrderStatus(o.status) !== "CANCELLED"
  );
  const paidTodayOrders = todaysOrders.filter(
    (o) => normalizePaymentStatus(o.paymentStatus) === "PAID"
  );

  const paidTotal = paidTodayOrders.reduce((sum, o) => sum + o.total, 0);
  const todayOrdersCount = todaysOrders.length;
  const paidOrdersCount = paidTodayOrders.length;

  const completedOrders = todaysOrders.filter((o) => {
    const st = normalizeOrderStatus(o.status);
    return st === "COMPLETED" || st === "SERVED";
  }).length;

  const upiTotal = paidTodayOrders
    .filter((o) => o.paymentMethod === "upi_online")
    .reduce((sum, o) => sum + o.total, 0);

  const counterTotal = paidTodayOrders
    .filter((o) => o.paymentMethod === "counter")
    .reduce((sum, o) => sum + o.total, 0);

  const upiPendingTotal = validTodayOrders
    .filter(
      (o) =>
        o.paymentMethod === "upi_online" &&
        normalizePaymentStatus(o.paymentStatus) === "PENDING"
    )
    .reduce((sum, o) => sum + o.total, 0);

  const counterPendingTotal = validTodayOrders
    .filter(
      (o) =>
        o.paymentMethod === "counter" &&
        normalizePaymentStatus(o.paymentStatus) === "PENDING"
    )
    .reduce((sum, o) => sum + o.total, 0);

  const pendingPaymentTotal = upiPendingTotal + counterPendingTotal;

  return {
    todaySales: paidTotal,
    todayOrdersCount,
    paidOrdersCount,
    completedOrders,
    upiTotal,
    counterTotal,
    upiPendingTotal,
    counterPendingTotal,
    paidTotal,
    pendingPaymentTotal,
  };
}
