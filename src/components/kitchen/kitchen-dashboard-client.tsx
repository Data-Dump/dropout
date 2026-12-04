"use client";

import React, { useState, useMemo, useEffect, useRef, useCallback } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { AdminAuthGate } from "@/components/admin/admin-auth-gate";
import { OrderTicketCard } from "@/components/kitchen/order-ticket-card";
import { useRestaurant } from "@/lib/store/restaurant-store";
import { MOCK_MENU_ITEMS } from "@/lib/data/mock-menu";
import { OrderStatus } from "@/types";
import { normalizeOrderStatus } from "@/lib/utils";
import { playNewOrderChime, stopNewOrderChime, unlockAudioContext } from "@/lib/audio";
import {
  CheckCircle2,
  Volume2,
  VolumeX,
  LogOut,
  Ban,
} from "lucide-react";
import { toast } from "sonner";

export function KitchenDashboardClient() {
  const router = useRouter();
  const {
    orders,
    menuItems,
    updateOrderStatus,
    isAdminAuthenticated,
    isAuthChecking,
    adminLogout,
  } = useRestaurant();

  const [filter, setFilter] = useState<"all_active" | "received" | "preparing" | "ready" | "history" | "cancelled">("all_active");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [cancelledAlertIds, setCancelledAlertIds] = useState<string[]>([]);

  const knownOrderIdsRef = useRef<Set<string>>(new Set());
  const prevOrderStatusMapRef = useRef<Map<string, OrderStatus>>(new Map());
  const isInitialMount = useRef(true);

  // Shared 30s clock tick for all cards (avoids per-card timers)
  useEffect(() => {
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  // Pre-index combo contents once instead of searching menu items inside every card row
  const comboLookup = useMemo(() => {
    const map = new Map<string, string[]>();
    const addSource = (items: typeof menuItems) => {
      for (const m of items) {
        const combo =
          m.comboIncludes ||
          (m.description?.includes("+")
            ? m.description.split("+").map((s) => s.trim()).filter(Boolean)
            : undefined);
        if (combo && combo.length > 0) {
          map.set(m.id, combo);
          map.set(m.name.trim().toLowerCase(), combo);
        }
      }
    };
    addSource(MOCK_MENU_ITEMS);
    addSource(menuItems);
    return map;
  }, [menuItems]);

  // Monitor incoming new orders for sound alert & detect active orders cancelled from Admin
  useEffect(() => {
    const currentOrderIds = new Set(orders.map((o) => o.id));
    const nextStatusMap = new Map<string, OrderStatus>();
    for (const o of orders) {
      nextStatusMap.set(o.id, normalizeOrderStatus(o.status));
    }

    if (isInitialMount.current) {
      if (orders.length > 0) {
        knownOrderIdsRef.current = currentOrderIds;
        prevOrderStatusMapRef.current = nextStatusMap;
        isInitialMount.current = false;
      }
      return;
    }

    const newlyArrivedOrders = orders.filter(
      (o) => !knownOrderIdsRef.current.has(o.id) && normalizeOrderStatus(o.status) === "NEW"
    );

    if (newlyArrivedOrders.length > 0 && soundEnabled) {
      playNewOrderChime();
    }

    const newlyCancelled = orders.filter((o) => {
      const prevStatus = prevOrderStatusMapRef.current.get(o.id);
      const currStatus = normalizeOrderStatus(o.status);
      return (
        currStatus === "CANCELLED" &&
        prevStatus !== undefined &&
        prevStatus !== "CANCELLED" &&
        prevStatus !== "SERVED" &&
        prevStatus !== "COMPLETED"
      );
    });

    if (newlyCancelled.length > 0) {
      setCancelledAlertIds((prev) => {
        const next = new Set(prev);
        for (const o of newlyCancelled) next.add(o.id);
        return Array.from(next);
      });
      for (const o of newlyCancelled) {
        toast.error(`ORDER CANCELLED: ${o.tableNumber} (${o.orderNumber}) — Stop cooking!`, {
          duration: 12000,
        });
      }
    }

    knownOrderIdsRef.current = currentOrderIds;
    prevOrderStatusMapRef.current = nextStatusMap;
  }, [orders, soundEnabled]);

  const displayedOrders = useMemo(() => {
    return orders.filter((o) => {
      const st = normalizeOrderStatus(o.status);
      switch (filter) {
        case "received":
          return st === "NEW" || st === "ACCEPTED";
        case "preparing":
          return st === "PREPARING";
        case "ready":
          return st === "READY";
        case "history":
          return st === "SERVED" || st === "COMPLETED";
        case "cancelled":
          return st === "CANCELLED";
        case "all_active":
        default:
          return st === "NEW" || st === "ACCEPTED" || st === "PREPARING" || st === "READY";
      }
    });
  }, [orders, filter]);

  const counts = useMemo(() => {
    let allActive = 0;
    let received = 0;
    let preparing = 0;
    let ready = 0;
    let history = 0;
    let cancelled = 0;

    for (const o of orders) {
      const st = normalizeOrderStatus(o.status);
      if (st === "NEW" || st === "ACCEPTED") {
        allActive++;
        received++;
      } else if (st === "PREPARING") {
        allActive++;
        preparing++;
      } else if (st === "READY") {
        allActive++;
        ready++;
      } else if (st === "SERVED" || st === "COMPLETED") {
        history++;
      } else if (st === "CANCELLED") {
        cancelled++;
      }
    }

    return { all_active: allActive, received, preparing, ready, history, cancelled };
  }, [orders]);

  const activeCancelledAlerts = useMemo(() => {
    if (cancelledAlertIds.length === 0) return [];
    const alertSet = new Set(cancelledAlertIds);
    return orders.filter(
      (o) => alertSet.has(o.id) && normalizeOrderStatus(o.status) === "CANCELLED"
    );
  }, [orders, cancelledAlertIds]);

  const dismissCancelledAlert = useCallback((orderId: string) => {
    setCancelledAlertIds((prev) => prev.filter((id) => id !== orderId));
  }, []);

  const handleUpdateStatus = useCallback(
    (orderId: string, status: OrderStatus) => {
      unlockAudioContext();
      stopNewOrderChime();
      updateOrderStatus(orderId, status);
    },
    [updateOrderStatus]
  );

  if (!isAuthChecking && !isAdminAuthenticated) {
    return <AdminAuthGate defaultRole="Kitchen" />;
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F5] text-stone-900">
      {/* Clean Bright Kitchen Header */}
      <header className="border-b border-stone-200 bg-white py-3 px-4 sm:px-6 sticky top-0 z-40 shadow-2xs">
        <div className="container max-w-7xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl overflow-hidden bg-white border border-stone-200 p-1">
              <Image
                src="/logo.png"
                alt="DROPOUT Cafe"
                width={44}
                height={44}
                className="h-full w-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-black tracking-tight text-stone-900 truncate">
                  Kitchen Orders
                </h1>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200 shrink-0">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  Live
                </span>
              </div>
              <p className="text-xs text-stone-500 font-medium hidden sm:block">
                Tap buttons on each order card as you cook and serve
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                unlockAudioContext();
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) {
                  playNewOrderChime();
                  toast.success("Order bell ON");
                } else {
                  stopNewOrderChime();
                  toast.info("Order bell muted");
                }
              }}
              className={`min-h-[44px] flex items-center gap-1.5 px-3.5 rounded-xl border text-xs sm:text-sm font-black touch-manipulation ${
                soundEnabled
                  ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                  : "bg-stone-100 border-stone-300 text-stone-600"
              }`}
            >
              {soundEnabled ? (
                <>
                  <Volume2 className="h-4 w-4 text-emerald-600" />
                  <span>Bell On</span>
                </>
              ) : (
                <>
                  <VolumeX className="h-4 w-4" />
                  <span>Muted</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={async () => {
                stopNewOrderChime();
                await adminLogout();
                toast.info("Kitchen locked");
                router.refresh();
              }}
              className="min-h-[44px] flex items-center gap-1.5 px-3.5 rounded-xl border border-stone-300 bg-white hover:bg-rose-50 text-rose-700 text-xs sm:text-sm font-black touch-manipulation"
              title="Lock Kitchen Screen"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Lock</span>
            </button>
          </div>
        </div>
      </header>

      {/* Large Thumb-Friendly Filter Tabs */}
      <section className="border-b border-stone-200 bg-white/95 py-2.5 px-4 sm:px-6 sticky top-[69px] z-30">
        <div className="container max-w-7xl mx-auto flex items-center gap-2 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setFilter("all_active")}
            className={`min-h-[44px] shrink-0 px-4 rounded-xl text-sm font-black flex items-center gap-2 touch-manipulation ${
              filter === "all_active"
                ? "bg-stone-900 text-white shadow-xs"
                : "bg-stone-100 text-stone-700 hover:bg-stone-200"
            }`}
          >
            <span>Active</span>
            <span className="px-2 py-0.5 rounded-full bg-amber-500 text-stone-950 text-xs font-black">
              {counts.all_active}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilter("received")}
            className={`min-h-[44px] shrink-0 px-4 rounded-xl text-sm font-black flex items-center gap-2 touch-manipulation ${
              filter === "received"
                ? "bg-amber-500 text-stone-950 shadow-xs"
                : "bg-stone-100 text-stone-700 hover:bg-stone-200"
            }`}
          >
            <span>New</span>
            <span className="px-2 py-0.5 rounded-full bg-black/15 text-xs font-black">
              {counts.received}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilter("preparing")}
            className={`min-h-[44px] shrink-0 px-4 rounded-xl text-sm font-black flex items-center gap-2 touch-manipulation ${
              filter === "preparing"
                ? "bg-orange-600 text-white shadow-xs"
                : "bg-stone-100 text-stone-700 hover:bg-stone-200"
            }`}
          >
            <span>Cooking</span>
            <span className="px-2 py-0.5 rounded-full bg-black/15 text-xs font-black">
              {counts.preparing}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilter("ready")}
            className={`min-h-[44px] shrink-0 px-4 rounded-xl text-sm font-black flex items-center gap-2 touch-manipulation ${
              filter === "ready"
                ? "bg-emerald-600 text-white shadow-xs"
                : "bg-stone-100 text-stone-700 hover:bg-stone-200"
            }`}
          >
            <span>Ready</span>
            <span className="px-2 py-0.5 rounded-full bg-black/15 text-xs font-black">
              {counts.ready}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilter("history")}
            className={`min-h-[44px] shrink-0 px-4 rounded-xl text-sm font-black flex items-center gap-2 touch-manipulation ${
              filter === "history"
                ? "bg-stone-700 text-white shadow-xs"
                : "bg-stone-100 text-stone-700 hover:bg-stone-200"
            }`}
          >
            <span>Done</span>
            <span className="text-xs font-bold opacity-80">({counts.history})</span>
          </button>

          <button
            type="button"
            onClick={() => setFilter("cancelled")}
            className={`min-h-[44px] shrink-0 px-4 rounded-xl text-sm font-black flex items-center gap-2 touch-manipulation ${
              filter === "cancelled"
                ? "bg-rose-600 text-white shadow-xs"
                : counts.cancelled > 0
                ? "bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
                : "bg-stone-100 text-stone-700 hover:bg-stone-200"
            }`}
          >
            <Ban className="h-4 w-4" />
            <span>Cancelled</span>
            <span className="text-xs font-bold opacity-80">({counts.cancelled})</span>
          </button>
        </div>
      </section>

      {/* Orders Grid */}
      <main className="container max-w-7xl mx-auto px-4 sm:px-6 py-5 flex-1 space-y-5">
        {/* Loud Stop-Cooking Alert Banner for Orders Cancelled From Admin */}
        {activeCancelledAlerts.length > 0 && (
          <div className="space-y-3">
            {activeCancelledAlerts.map((cancelledOrder) => (
              <div
                key={cancelledOrder.id}
                className="rounded-2xl border-2 border-rose-600 bg-rose-50 p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 text-white px-2.5 py-1 text-xs font-black uppercase tracking-wide">
                      <Ban className="h-3.5 w-3.5" />
                      Order Cancelled — Stop Cooking
                    </span>
                    <span className="text-lg font-black text-rose-950">
                      {cancelledOrder.tableNumber} • {cancelledOrder.orderNumber}
                    </span>
                  </div>
                  <p className="text-sm font-bold text-rose-900">
                    Items:{" "}
                    {cancelledOrder.items
                      .map((item) => `${item.quantity}x ${item.name}`)
                      .join(", ")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => dismissCancelledAlert(cancelledOrder.id)}
                  className="min-h-[48px] shrink-0 px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-sm shadow-xs touch-manipulation active:scale-[0.98]"
                >
                  OK, Stop Cooking
                </button>
              </div>
            ))}
          </div>
        )}

        {displayedOrders.length === 0 ? (
          <div className="py-20 text-center space-y-3">
            <div className="mx-auto h-16 w-16 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <h3 className="font-black text-xl text-stone-900">No Pending Orders</h3>
            <p className="text-sm text-stone-500 max-w-sm mx-auto">
              New orders will appear here automatically with a bell sound.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
            {displayedOrders.map((order) => (
              <OrderTicketCard
                key={order.id}
                order={order}
                onUpdateStatus={handleUpdateStatus}
                comboLookup={comboLookup}
                nowMs={nowMs}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
