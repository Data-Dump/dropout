import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Format numeric value into Indian Rupee (₹) format
 * e.g., 249 => "₹249", 1250.5 => "₹1,250.50"
 */
export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

/**
 * Convert integer paise to Rupees (e.g. 6900 => 69, 1250 => 12.5)
 */
export function paiseToRupees(paise: number): number {
  return Number((paise / 100).toFixed(2));
}

/**
 * Convert Rupees to integer paise (e.g. 69 => 6900, 12.5 => 1250)
 */
export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

/**
 * Tables supported by DROPOUT Cafe & Restro (10 Tables)
 */
export const DROPOUT_TABLES = [
  "Table 01",
  "Table 02",
  "Table 03",
  "Table 04",
  "Table 05",
  "Table 06",
  "Table 07",
  "Table 08",
  "Table 09",
  "Table 10",
] as const;

export const TAKEAWAY_TABLE = "Takeaway" as const;

export type TableNumber = string;

export function isTakeawayTable(table?: string | null): boolean {
  return (table || "").trim().toLowerCase() === "takeaway";
}

export function normalizeTableNumber(rawTable: string | null | undefined): TableNumber | null {
  if (!rawTable) return null;
  const cleaned = rawTable.trim().toLowerCase();

  // Strictly match anchored patterns: "table 01", "table-01", "table_1", "01", "1", "10"
  const match = cleaned.match(/^(?:table\s*[-_]?\s*)?(\d{1,2})$/i);
  if (!match) return null;

  const num = parseInt(match[1], 10);
  if (num >= 1 && num <= 99) {
    return `Table ${num.toString().padStart(2, "0")}` as TableNumber;
  }
  return null;
}

/**
 * Normalizes any order status representation to the standard canonical status:
 * NEW, ACCEPTED, PREPARING, READY, SERVED, COMPLETED, CANCELLED
 */
export function normalizeOrderStatus(rawStatus?: string | null): "NEW" | "ACCEPTED" | "PREPARING" | "READY" | "SERVED" | "COMPLETED" | "CANCELLED" {
  if (!rawStatus) return "NEW";
  const s = rawStatus.trim().toUpperCase();
  if (s === "RECEIVED" || s === "NEW") return "NEW";
  if (s === "ACCEPTED") return "ACCEPTED";
  if (s === "PREPARING") return "PREPARING";
  if (s === "READY") return "READY";
  if (s === "SERVED") return "SERVED";
  if (s === "COMPLETED") return "COMPLETED";
  if (s === "CANCELLED" || s === "CANCELED") return "CANCELLED";
  return "NEW";
}

/**
 * Normalizes any payment status representation to the standard canonical status:
 * PENDING, PAID, FAILED, REFUNDED, CANCELLED
 */
export function normalizePaymentStatus(rawStatus?: string | null): "PENDING" | "PAID" | "FAILED" | "REFUNDED" | "CANCELLED" {
  if (!rawStatus) return "PENDING";
  const s = rawStatus.trim().toUpperCase();
  if (s === "PAID") return "PAID";
  if (s === "FAILED") return "FAILED";
  if (s === "REFUNDED") return "REFUNDED";
  if (s === "CANCELLED" || s === "CANCELED") return "CANCELLED";
  return "PENDING";
}

/**
 * Checks whether a menu item is a pizza (by item name, category name, or category ID).
 */
export function isPizzaItem(name?: string, categoryName?: string, categoryId?: string): boolean {
  const n = (name || "").toLowerCase();
  const c = (categoryName || "").toLowerCase();
  const id = (categoryId || "").toLowerCase();
  return n.includes("pizza") || c.includes("pizza") || id.includes("pizza");
}

/**
 * Per-unit parcel/packing charge in rupees: ₹15 for pizzas, ₹10 for all other items.
 */
export function getItemParcelChargeRupees(name?: string, categoryName?: string, categoryId?: string): number {
  return isPizzaItem(name, categoryName, categoryId) ? 15 : 10;
}

/**
 * Per-unit parcel/packing charge in paise: 1500 paise (₹15) for pizzas, 1000 paise (₹10) for all other items.
 */
export function getItemParcelChargePaise(name?: string, categoryName?: string, categoryId?: string): number {
  return isPizzaItem(name, categoryName, categoryId) ? 1500 : 1000;
}

/**
 * Flat order-level parcel charge in rupees for Takeaway orders:
 * ₹15 flat if any item in the order is a pizza, otherwise ₹10 flat.
 */
export function getTakeawayFlatParcelChargeRupees(
  items: Array<{ name?: string; categoryName?: string; categoryId?: string }>
): number {
  if (!items || items.length === 0) return 0;
  return items.some((it) => isPizzaItem(it.name, it.categoryName, it.categoryId)) ? 15 : 10;
}

/**
 * Flat order-level parcel charge in paise for Takeaway orders:
 * 1500 paise (₹15) flat if any item is a pizza, otherwise 1000 paise (₹10) flat.
 */
export function getTakeawayFlatParcelChargePaise(
  items: Array<{ name?: string; categoryName?: string; categoryId?: string }>
): number {
  if (!items || items.length === 0) return 0;
  return items.some((it) => isPizzaItem(it.name, it.categoryName, it.categoryId)) ? 1500 : 1000;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Returns the YYYY-MM-DD calendar date in Indian Standard Time (UTC+05:30).
 */
export function getIstDateKey(input: Date | string | number = new Date()): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return "";
  const istShifted = new Date(date.getTime() + IST_OFFSET_MS);
  const yyyy = istShifted.getUTCFullYear();
  const mm = String(istShifted.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(istShifted.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Returns the UTC Date representing 00:00:00.000 IST on the date (or `daysAgo` days prior).
 */
export function getIstStartOfDay(input: Date | string | number = new Date(), daysAgo = 0): Date {
  const date = input instanceof Date ? input : new Date(input);
  const istShifted = new Date(date.getTime() + IST_OFFSET_MS);
  const utcMidnightMs = Date.UTC(
    istShifted.getUTCFullYear(),
    istShifted.getUTCMonth(),
    istShifted.getUTCDate() - daysAgo,
    0,
    0,
    0,
    0
  );
  return new Date(utcMidnightMs - IST_OFFSET_MS);
}
