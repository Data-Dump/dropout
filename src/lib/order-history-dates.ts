import type { Order } from "@/types";
import { getIstDateKey, normalizeOrderStatus, normalizePaymentStatus } from "@/lib/utils";

export type OrderDatePreset = "all" | "today" | "yesterday" | "week" | "custom";

export interface IstDateRange {
  startDate: string;
  endDate: string;
  label: string;
}

export interface OrderDateSection {
  dateKey: string;
  label: string;
  orders: Order[];
  totalAmount: number;
  paidAmount: number;
}

/**
 * Resolves IST YYYY-MM-DD bounds for quick presets (Today, Yesterday, Last 7 Days, Custom).
 */
export function getOrderDateRangeForPreset(
  preset: OrderDatePreset,
  selectedDate?: string,
  nowMs: number = Date.now()
): IstDateRange {
  const todayKey = getIstDateKey(nowMs);
  const yesterdayKey = getIstDateKey(nowMs - 24 * 60 * 60 * 1000);
  const weekStartKey = getIstDateKey(nowMs - 6 * 24 * 60 * 60 * 1000);

  if (preset === "today") {
    return { startDate: todayKey, endDate: todayKey, label: "Today" };
  }
  if (preset === "yesterday") {
    return { startDate: yesterdayKey, endDate: yesterdayKey, label: "Yesterday" };
  }
  if (preset === "week") {
    return { startDate: weekStartKey, endDate: todayKey, label: "Last 7 Days" };
  }
  if (preset === "custom" && selectedDate) {
    return { startDate: selectedDate, endDate: selectedDate, label: selectedDate };
  }
  return { startDate: "", endDate: "", label: "All Dates" };
}

/**
 * Filters orders to the given inclusive IST calendar date range.
 */
export function filterOrdersByIstDateRange(orders: Order[], range: IstDateRange): Order[] {
  if (!range.startDate && !range.endDate) {
    return orders;
  }
  return orders.filter((ord) => {
    const istDate = getIstDateKey(ord.createdAt);
    if (!istDate) return false;
    if (range.startDate && istDate < range.startDate) return false;
    if (range.endDate && istDate > range.endDate) return false;
    return true;
  });
}

export function formatIstDateSectionLabel(dateKey: string, nowMs: number = Date.now()): string {
  if (!dateKey || dateKey === "unknown") return "Other Dates";
  const todayKey = getIstDateKey(nowMs);
  const yesterdayKey = getIstDateKey(nowMs - 24 * 60 * 60 * 1000);
  const formatted = new Date(`${dateKey}T12:00:00+05:30`).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  if (dateKey === todayKey) return `Today — ${formatted}`;
  if (dateKey === yesterdayKey) return `Yesterday — ${formatted}`;
  return formatted;
}

/**
 * Groups orders automatically by IST calendar date (newest date first: Today, Yesterday, older)
 * and sorts orders within each date section chronologically newest-first.
 */
export function groupOrdersByIstDate(
  orders: Order[],
  nowMs: number = Date.now()
): OrderDateSection[] {
  const sectionMap = new Map<string, Order[]>();

  for (const ord of orders) {
    const dateKey = getIstDateKey(ord.createdAt) || "unknown";
    if (!sectionMap.has(dateKey)) {
      sectionMap.set(dateKey, []);
    }
    sectionMap.get(dateKey)!.push(ord);
  }

  return Array.from(sectionMap.entries())
    .sort((a, b) => {
      if (a[0] === "unknown") return 1;
      if (b[0] === "unknown") return -1;
      return b[0].localeCompare(a[0]);
    })
    .map(([dateKey, dayOrders]) => {
      const sortedOrders = [...dayOrders].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      const nonCancelled = sortedOrders.filter(
        (o) => normalizeOrderStatus(o.status) !== "CANCELLED"
      );
      const totalAmount = nonCancelled.reduce((sum, o) => sum + o.total, 0);
      const paidAmount = nonCancelled
        .filter((o) => normalizePaymentStatus(o.paymentStatus) === "PAID")
        .reduce((sum, o) => sum + o.total, 0);

      return {
        dateKey,
        label: formatIstDateSectionLabel(dateKey, nowMs),
        orders: sortedOrders,
        totalAmount,
        paidAmount,
      };
    });
}
