"use client";

import React, { useState } from "react";
import { Order, OrderStatus } from "@/types";
import { normalizeOrderStatus } from "@/lib/utils";
import { DietBadge } from "@/components/ui/diet-badge";
import {
  Clock,
  ChefHat,
  CheckCircle2,
  Bell,
  AlertTriangle,
  Check,
  CheckSquare,
  Square,
  Layers,
  Package,
} from "lucide-react";

interface OrderTicketCardProps {
  order: Order;
  onUpdateStatus: (orderId: string, status: OrderStatus) => void;
  comboLookup: Map<string, string[]>;
  nowMs: number;
}

export const OrderTicketCard = React.memo(function OrderTicketCard({
  order,
  onUpdateStatus,
  comboLookup,
  nowMs,
}: OrderTicketCardProps) {
  const status = normalizeOrderStatus(order.status);
  const [checkedItemIds, setCheckedItemIds] = useState<Set<string>>(new Set());

  const createdTime = new Date(order.createdAt).getTime();
  const elapsedMinutes = Math.max(0, Math.floor((nowMs - createdTime) / 60000));
  const isDelayed =
    elapsedMinutes >= 20 &&
    status !== "READY" &&
    status !== "SERVED" &&
    status !== "COMPLETED" &&
    status !== "CANCELLED";
  const isUrgent = elapsedMinutes >= 15 && !isDelayed && status !== "CANCELLED";

  const toggleItemChecked = (itemId: string) => {
    setCheckedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  const cardStyle =
    status === "NEW"
      ? "border-2 border-amber-500 bg-amber-50/40 shadow-sm"
      : status === "ACCEPTED"
      ? "border-2 border-sky-500 bg-white shadow-sm"
      : status === "PREPARING"
      ? "border-2 border-orange-500 bg-white shadow-sm"
      : status === "READY"
      ? "border-2 border-emerald-500 bg-emerald-50/40 shadow-sm"
      : status === "CANCELLED"
      ? "border-2 border-rose-500 bg-rose-50/70 shadow-sm"
      : isDelayed
      ? "border-2 border-rose-500 bg-rose-50/30 shadow-sm"
      : "border border-stone-200 bg-white";

  return (
    <div className={`flex flex-col justify-between rounded-2xl p-4 sm:p-5 ${cardStyle}`}>
      <div>
        {/* Ticket Header */}
        <div className="flex items-start justify-between gap-2 border-b border-stone-200 pb-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-2xl sm:text-3xl font-black tracking-tight text-stone-900">
                {order.tableNumber}
              </span>
              <span className="px-2 py-0.5 rounded-md font-mono text-xs font-bold bg-stone-100 text-stone-700 border border-stone-200">
                {order.orderNumber}
              </span>
            </div>

            <div className="flex items-center gap-1.5 text-xs font-bold mt-1.5">
              <Clock className="h-3.5 w-3.5 text-stone-500" />
              <span
                className={
                  isDelayed
                    ? "text-rose-600 font-black"
                    : isUrgent
                    ? "text-amber-700 font-black"
                    : "text-stone-600"
                }
              >
                {elapsedMinutes === 0 ? "Just now" : `${elapsedMinutes}m ago`}
              </span>
              {isDelayed && (
                <span className="inline-flex items-center gap-0.5 text-rose-600 font-black ml-1">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  LATE
                </span>
              )}
            </div>
          </div>

          <div className="shrink-0">
            {status === "NEW" && (
              <span className="inline-block rounded-lg bg-amber-500 text-stone-950 font-black px-3 py-1.5 text-xs uppercase tracking-wide">
                New
              </span>
            )}
            {status === "ACCEPTED" && (
              <span className="inline-block rounded-lg bg-sky-600 text-white font-black px-3 py-1.5 text-xs uppercase tracking-wide">
                Accepted
              </span>
            )}
            {status === "PREPARING" && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-orange-600 text-white font-black px-3 py-1.5 text-xs uppercase tracking-wide">
                <ChefHat className="h-3.5 w-3.5" />
                Cooking
              </span>
            )}
            {status === "READY" && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 text-white font-black px-3 py-1.5 text-xs uppercase tracking-wide">
                <Bell className="h-3.5 w-3.5" />
                Ready
              </span>
            )}
            {(status === "SERVED" || status === "COMPLETED") && (
              <span className="inline-block rounded-lg bg-stone-200 text-stone-700 font-bold px-3 py-1.5 text-xs uppercase">
                Done
              </span>
            )}
            {status === "CANCELLED" && (
              <span className="inline-block rounded-lg bg-rose-600 text-white font-black px-3 py-1.5 text-xs uppercase tracking-wide">
                Cancelled — Do Not Cook
              </span>
            )}
          </div>
        </div>

        {/* Special Order Notes */}
        {order.notes && (
          <div className="mt-3 rounded-xl bg-amber-100/80 border border-amber-300 px-3 py-2 text-xs font-bold text-amber-950">
            Note: {order.notes}
          </div>
        )}

        {/* Ordered Items List */}
        <div className="my-3 space-y-2 divide-y divide-stone-100">
          {order.items.map((item) => {
            const isChecked = checkedItemIds.has(item.id);
            const cleanName = item.name.replace(/\s*\([^)]*\)$/, "").trim().toLowerCase();
            const comboContents =
              item.comboIncludes ||
              comboLookup.get(item.menuItemId) ||
              comboLookup.get(cleanName);

            const isParcel =
              item.isParcel ||
              Boolean(item.specialInstructions?.includes("[PARCEL]"));
            const cleanNote = item.specialInstructions
              ? item.specialInstructions.replace(/\[PARCEL\]\s*/g, "").trim()
              : "";

            return (
              <div
                key={item.id}
                onClick={() => toggleItemChecked(item.id)}
                className={`pt-2.5 first:pt-0 flex items-start gap-2.5 cursor-pointer rounded-xl p-1.5 active:bg-stone-100 touch-manipulation ${
                  isChecked ? "opacity-45" : ""
                }`}
              >
                <span className="mt-1 shrink-0 text-stone-400">
                  {isChecked ? (
                    <CheckSquare className="h-5 w-5 text-emerald-600" />
                  ) : (
                    <Square className="h-5 w-5 text-stone-300" />
                  )}
                </span>

                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-stone-900 text-white font-black text-sm">
                  {item.quantity}x
                </span>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <DietBadge type={item.dietType} size="sm" />
                    <span
                      className={`font-extrabold text-base leading-snug ${
                        status === "CANCELLED"
                          ? "line-through text-rose-800/75"
                          : isChecked
                          ? "line-through text-stone-400"
                          : "text-stone-900"
                      }`}
                    >
                      {item.name}
                    </span>
                    {isParcel && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-100 text-purple-900 border border-purple-300 text-[10px] font-black uppercase">
                        <Package className="h-3 w-3" />
                        Parcel
                      </span>
                    )}
                  </div>

                  {comboContents && comboContents.length > 0 && (
                    <div className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-200 text-xs space-y-1">
                      <div className="flex items-center gap-1 font-black text-[10px] uppercase text-amber-900">
                        <Layers className="h-3 w-3 text-amber-600" />
                        <span>Includes:</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {comboContents.map((cName, cIdx) => (
                          <span
                            key={cIdx}
                            className="inline-block px-2 py-0.5 rounded bg-white border border-amber-200 font-bold text-amber-950 text-[11px]"
                          >
                            {cName}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {item.selectedVariant && (
                    <span className="inline-block px-2 py-0.5 rounded bg-stone-100 text-xs font-bold text-stone-800 mt-1">
                      Size: {item.selectedVariant.name}
                    </span>
                  )}

                  {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                    <div className="text-xs font-bold text-amber-700 mt-1">
                      + {item.selectedAddOns.map((a) => a.name).join(", ")}
                    </div>
                  )}

                  {cleanNote && (
                    <div className="mt-1 rounded-md bg-rose-50 border border-rose-200 px-2 py-1 text-xs font-bold text-rose-700 flex items-center gap-1">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>{cleanNote}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Large Touch-Friendly Action Buttons */}
      <div className="mt-3 pt-3 border-t border-stone-200 space-y-2">
        <div className="flex items-center justify-between text-xs font-bold text-stone-500">
          <span>{order.items.reduce((sum, i) => sum + i.quantity, 0)} Items Total</span>
          {order.customerName && <span className="truncate max-w-[140px]">{order.customerName}</span>}
        </div>

        {status === "NEW" && (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onUpdateStatus(order.id, "ACCEPTED")}
              className="min-h-[52px] w-full rounded-xl border-2 border-sky-600 bg-sky-50 hover:bg-sky-100 active:scale-[0.98] text-sky-900 font-black text-sm flex items-center justify-center gap-1.5 touch-manipulation"
            >
              <Check className="h-5 w-5 stroke-[2.5]" />
              <span>Accept</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdateStatus(order.id, "PREPARING")}
              className="min-h-[52px] w-full rounded-xl bg-amber-600 hover:bg-amber-700 active:scale-[0.98] text-white font-black text-sm flex items-center justify-center gap-1.5 shadow-sm touch-manipulation"
            >
              <ChefHat className="h-5 w-5" />
              <span>Start Cooking</span>
            </button>
          </div>
        )}

        {status === "ACCEPTED" && (
          <button
            type="button"
            onClick={() => onUpdateStatus(order.id, "PREPARING")}
            className="min-h-[52px] w-full rounded-xl bg-amber-600 hover:bg-amber-700 active:scale-[0.98] text-white font-black text-base flex items-center justify-center gap-2 shadow-sm touch-manipulation"
          >
            <ChefHat className="h-5 w-5" />
            <span>Start Cooking</span>
          </button>
        )}

        {status === "PREPARING" && (
          <button
            type="button"
            onClick={() => onUpdateStatus(order.id, "READY")}
            className="min-h-[52px] w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white font-black text-base flex items-center justify-center gap-2 shadow-sm touch-manipulation"
          >
            <Bell className="h-5 w-5" />
            <span>Order Ready</span>
          </button>
        )}

        {status === "READY" && (
          <button
            type="button"
            onClick={() => onUpdateStatus(order.id, "COMPLETED")}
            className="min-h-[52px] w-full rounded-xl bg-stone-900 hover:bg-stone-800 active:scale-[0.98] text-white font-black text-base flex items-center justify-center gap-2 shadow-sm touch-manipulation"
          >
            <CheckCircle2 className="h-5 w-5 text-emerald-400" />
            <span>Served &amp; Done</span>
          </button>
        )}

        {status === "SERVED" && (
          <button
            type="button"
            onClick={() => onUpdateStatus(order.id, "COMPLETED")}
            className="min-h-[48px] w-full rounded-xl bg-stone-200 hover:bg-stone-300 active:scale-[0.98] text-stone-900 font-black text-sm flex items-center justify-center gap-1.5 touch-manipulation"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>Mark Done</span>
          </button>
        )}
      </div>
    </div>
  );
});
