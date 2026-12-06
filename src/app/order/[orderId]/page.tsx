"use client";

import React, { useEffect, useState, useCallback } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useRestaurant } from "@/lib/store/restaurant-store";
import { Navbar } from "@/components/common/navbar";
import { Footer } from "@/components/common/footer";
import { DietBadge } from "@/components/ui/diet-badge";
import { Badge } from "@/components/ui/badge";
import { formatCurrency, isTakeawayTable, normalizePaymentStatus } from "@/lib/utils";
import { Order } from "@/types";
import { initiateRazorpayPayment } from "@/lib/payments/razorpay-client";
import {
  BrowserWarningScreen,
  useBrowserCompatibility,
} from "@/components/common/browser-compatibility-guard";
import {
  CheckCircle2,
  CheckCircle,
  MapPin,
  ArrowLeft,
  Share2,
  RefreshCw,
  Coffee,
  Ticket,
  CreditCard,
  ShieldCheck,
  AlertTriangle,
  Package,
} from "lucide-react";
import { toast } from "sonner";

export default function OrderTrackingPage() {
  const params = useParams();
  const orderId = params?.orderId as string;
  const { getOrderById, updatePaymentStatus } = useRestaurant();

  const storeOrder = getOrderById(orderId);
  const [remoteOrder, setRemoteOrder] = useState<Order | null>(null);
  const [isLoading, setIsLoading] = useState(!storeOrder);
  const [isVerifyingPayment, setIsVerifyingPayment] = useState(false);
  const [showBrowserGuide, setShowBrowserGuide] = useState(false);

  const { report: compatReport, refresh: refreshCompat } = useBrowserCompatibility();
  const isOnlinePaymentCompatible = compatReport ? compatReport.isCompatible : true;

  // Prefer fresh remoteOrder fields when polled/fetched so webhook updates supersede cached local state
  const order: Order | undefined = remoteOrder || storeOrder || undefined;

  // Always fetch authoritative order snapshot on mount/reload so webhook updates while phone was off reflect immediately
  useEffect(() => {
    let isMounted = true;

    if (orderId) {
      fetch(`/api/orders?orderId=${encodeURIComponent(orderId)}`, { cache: "no-store" })
        .then((res) => res.json())
        .then((data) => {
          if (!isMounted) return;
          if (Array.isArray(data?.orders)) {
            const found = data.orders.find((o: Order) => o.id === orderId || o.orderNumber === orderId);
            if (found) {
              setRemoteOrder(found);
              if (normalizePaymentStatus(found.paymentStatus) === "PAID") {
                updatePaymentStatus(found.id, "PAID", { localOnly: true });
              }
            }
          }
          setIsLoading(false);
        })
        .catch(() => {
          if (isMounted) setIsLoading(false);
        });
    } else {
      setIsLoading(false);
    }

    return () => {
      isMounted = false;
    };
  }, [orderId, updatePaymentStatus]);

  // Verify payment status with server (webhook confirmation + Razorpay API check)
  const handleVerifyPayment = useCallback(async (isAutoPoll = false) => {
    if (!order) return;
    if (!isAutoPoll) setIsVerifyingPayment(true);

    try {
      const res = await fetch(
        `/api/payments/verify?orderId=${encodeURIComponent(order.id)}`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const data = await res.json();
        if (data?.status === "PAID") {
          updatePaymentStatus(order.id, "PAID", { localOnly: true });
          setRemoteOrder((prev) =>
            prev ? { ...prev, paymentStatus: "PAID" } : { ...order, paymentStatus: "PAID" }
          );
          if (!isAutoPoll) {
            toast.success("UPI payment verified successfully!");
          }
        } else if (data?.status === "FAILED") {
          updatePaymentStatus(order.id, "FAILED", { localOnly: true });
          setRemoteOrder((prev) =>
            prev ? { ...prev, paymentStatus: "FAILED" } : { ...order, paymentStatus: "FAILED" }
          );
          if (!isAutoPoll) {
            toast.info("Last payment attempt failed. You can retry below or pay at counter.");
          }
        } else if (!isAutoPoll) {
          toast.info("Payment is still pending confirmation.");
        }
      }
    } catch (e) {
      if (!isAutoPoll) console.warn("Verification error:", e);
    } finally {
      if (!isAutoPoll) setIsVerifyingPayment(false);
    }
  }, [order, updatePaymentStatus]);

  // Auto-poll & immediate focus/visibility re-check while unpaid
  useEffect(() => {
    if (!order) return;
    const isPaid = normalizePaymentStatus(order.paymentStatus) === "PAID";
    if (isPaid) return;

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        handleVerifyPayment(true);
      }
    };

    const interval = setInterval(() => {
      handleVerifyPayment(true);
    }, 4000);

    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, [order, handleVerifyPayment]);

  const handlePayWithRazorpay = async () => {
    if (!order) return;
    const latestCompat = refreshCompat();
    if (!latestCompat.isCompatible) {
      setShowBrowserGuide(true);
      toast.error("Please open this website in Chrome or Safari to pay online.");
      return;
    }

    setIsVerifyingPayment(true);
    try {
      await initiateRazorpayPayment({
        amountPaise: order.totalPaise || Math.round(order.total * 100),
        orderId: order.id,
        tableNumber: order.tableNumber,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        onSuccess: async () => {
          updatePaymentStatus(order.id, "PAID", { localOnly: true });
          setRemoteOrder((prev) =>
            prev ? { ...prev, paymentStatus: "PAID" } : { ...order, paymentStatus: "PAID" }
          );
          toast.success("Payment verified! Order marked as PAID.");
        },
        onFailure: (errMsg) => {
          handleVerifyPayment(true);
          toast.error(`Payment not completed: ${errMsg}`);
        },
      });
    } catch (err) {
      console.error("Razorpay payment error:", err);
    } finally {
      setIsVerifyingPayment(false);
    }
  };

  const handleShare = () => {
    if (navigator.share) {
      navigator
        .share({
          title: `DROPOUT Cafe - Order #${order?.orderNumber}`,
          text: `Here is the receipt for our order at ${order?.tableNumber}.`,
          url: window.location.href,
        })
        .catch(() => {});
    } else {
      navigator.clipboard.writeText(window.location.href);
      toast.success("Receipt link copied to clipboard");
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Navbar />
        <main className="container max-w-md mx-auto my-auto px-4 py-20 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-secondary text-primary animate-spin">
            <RefreshCw className="h-6 w-6" />
          </div>
          <p className="text-sm font-semibold text-muted-foreground">
            Loading order details...
          </p>
        </main>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Navbar />
        <main className="container max-w-md mx-auto my-auto px-4 py-20 text-center space-y-4">
          <h2 className="text-xl font-bold text-foreground">Order Not Found</h2>
          <p className="text-sm text-muted-foreground">
            We couldn&apos;t find this order. Please check the order number or place a new order from your table.
          </p>
          <Link
            href="/"
            className="inline-flex h-10 items-center justify-center rounded-xl bg-primary px-6 text-sm font-bold text-primary-foreground hover:bg-primary/90"
          >
            View Menu
          </Link>
        </main>
      </div>
    );
  }

  const isTakeaway = isTakeawayTable(order.tableNumber);
  const tableSlug = order.tableNumber.toLowerCase().replace(/\s+/g, "");
  const paymentStatus = normalizePaymentStatus(order.paymentStatus);
  const isPaid = paymentStatus === "PAID";
  const isCounter = order.paymentMethod === "counter";

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar mode={isTakeaway ? "takeaway" : "dine_in"} />

      <main className="container max-w-lg mx-auto px-4 py-6 sm:py-8 space-y-5 flex-1">
        {/* Navigation Bar */}
        <div className="flex items-center justify-between">
          <Link
            href={isTakeaway ? "/takeaway" : `/table/${tableSlug}`}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{isTakeaway ? "Order more Takeaway" : `Order more for ${order.tableNumber}`}</span>
          </Link>

          <button
            onClick={handleShare}
            className="inline-flex items-center gap-1.5 text-xs text-primary font-bold hover:underline"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>Share Bill</span>
          </button>
        </div>

        {/* Order Confirmed Header */}
        <div className="rounded-3xl border border-emerald-200/80 bg-emerald-50/40 p-6 text-center space-y-2.5 shadow-xs">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-sm">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <div>
            <span className="text-[11px] font-black uppercase tracking-wider text-emerald-800 block">
              Order Confirmed & Placed!
            </span>
            <h1 className="text-2xl font-black text-foreground tracking-tight mt-0.5">
              Order #{order.orderNumber}
            </h1>
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white text-foreground font-black text-xs shadow-xs border border-emerald-200/80">
            <MapPin className="h-3.5 w-3.5 text-primary" />
            <span>{isTakeaway ? "Takeaway Order (Self-Pickup)" : `Dining At ${order.tableNumber}`}</span>
          </div>

          <p className="text-xs text-muted-foreground max-w-xs mx-auto pt-1">
            Our cafe team has received your order and is preparing it fresh!
          </p>
        </div>

        {/* PAYMENT STATUS CARD */}
        {/* 1. Paid Online via UPI */}
        {isPaid && (
          <div className="rounded-2xl border border-emerald-300 bg-emerald-50/60 p-4 shadow-xs flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <CheckCircle className="h-5 w-5" />
              </div>
              <div>
                <h4 className="font-black text-sm text-emerald-950">
                  Payment Confirmed ({formatCurrency(order.total)})
                </h4>
                <p className="text-[11px] text-emerald-800">
                  {order.paymentMethod === "upi_online" ? "Paid Online via UPI" : "Settled at Counter"} • Thank you!
                </p>
              </div>
            </div>
            <Badge className="bg-emerald-600 text-white font-mono text-[10px] font-black">
              PAID
            </Badge>
          </div>
        )}

        {/* Takeaway Polite Pickup Caution (highlighted after confirmation) */}
        {isTakeaway && (isPaid || isCounter) && (
          <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/90 p-4 shadow-xs flex items-start gap-3 animate-in fade-in slide-in-from-top-2 duration-500">
            <div className="h-9 w-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-2xs">
              <Package className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="font-black text-xs sm:text-sm text-amber-950">
                  Please Collect Your Takeaway On Time
                </h4>
                {isPaid && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-900 font-bold text-[10px] uppercase tracking-wider animate-pulse">
                    Pickup Notice
                  </span>
                )}
              </div>
              <p className="text-[11px] sm:text-xs text-amber-900/90 leading-relaxed">
                Your order will be freshly prepared, carefully packed, and placed at our pickup counter. We kindly request you to arrive on time so you enjoy it fresh &amp; warm — please note that DROPOUT Cafe is not responsible for any change in freshness, warmth, or quality if pickup is delayed.
              </p>
            </div>
          </div>
        )}

        {/* 2. Pay at Counter - McDonald's / Starbucks Token Rule */}
        {!isPaid && isCounter && (
          <div className="rounded-3xl border-2 border-amber-500/40 bg-amber-50/60 dark:bg-amber-950/20 p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-amber-200/80 dark:border-amber-900/60 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="h-10 w-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center font-bold shadow-xs">
                  <Ticket className="h-5 w-5" />
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-800 dark:text-amber-300 block">
                    {isTakeaway ? "Takeaway Pickup Token" : "Dining Token"}
                  </span>
                  <h3 className="text-xl font-black text-amber-950 dark:text-amber-100">
                    Token #{order.orderNumber}
                  </h3>
                </div>
              </div>
              <Badge className="bg-amber-600 text-white font-bold text-xs uppercase px-2.5 py-1">
                Pay at Counter
              </Badge>
            </div>

            <div className="rounded-2xl bg-white dark:bg-card p-4 border border-amber-200/70 dark:border-amber-900/50 space-y-2.5 text-xs">
              <div className="flex items-start gap-2.5">
                <span className="h-5 w-5 rounded-full bg-amber-500 text-white font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <p className="text-foreground font-semibold leading-relaxed">
                  Please show this <strong>Token #{order.orderNumber}</strong> at the counter and pay <strong>{formatCurrency(order.total)}</strong> via Cash or UPI.
                </p>
              </div>

              <div className="flex items-start gap-2.5">
                <span className="h-5 w-5 rounded-full bg-emerald-600 text-white font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <p className="text-foreground font-semibold leading-relaxed">
                  Our chef will start freshly preparing your food as soon as your token is confirmed!
                </p>
              </div>
            </div>
          </div>
        )}

        {/* 3. Razorpay Online Payment Card (If Not Paid) */}
        {!isPaid && (
          <div className="rounded-2xl border-2 border-primary/20 bg-card p-5 sm:p-6 shadow-md space-y-4">
            <div className="flex items-center justify-between border-b border-border/60 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl bg-primary text-primary-foreground flex items-center justify-center font-black text-sm">
                  <CreditCard className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-foreground">Pay Online via UPI</h3>
                  <p className="text-[11px] text-muted-foreground">UPI (GPay, Paytm, PhonePe, Any UPI)</p>
                </div>
              </div>
              <Badge variant="amber" className="animate-pulse font-bold text-xs">
                {paymentStatus === "FAILED" ? "Payment Failed" : "Awaiting Payment"}
              </Badge>
            </div>

            {paymentStatus === "FAILED" && (
              <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-900">
                Your last UPI/card attempt did not go through. You can safely retry below or pay at the billing counter.
              </div>
            )}

            {compatReport && !isOnlinePaymentCompatible && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    Your current browser may not support UPI app redirects. Open in{" "}
                    <strong>{compatReport.os === "android" ? "Chrome" : compatReport.os === "ios" ? "Safari" : "a recommended browser"}</strong>{" "}
                    to complete online payment.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBrowserGuide(true)}
                  className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#C35B29] text-white font-bold text-[11px]"
                >
                  Open Browser
                </button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-1">
              <div className="w-full sm:w-auto space-y-1">
                <div className="flex items-baseline gap-2">
                  <span className="text-xs text-muted-foreground font-semibold">Total Payable:</span>
                  <span className="text-xl font-black text-primary">{formatCurrency(order.total)}</span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Order Token: <strong className="font-mono text-foreground">{order.orderNumber}</strong> • {order.tableNumber}
                </p>
              </div>

              <div className="w-full sm:w-auto flex flex-col sm:flex-row items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handlePayWithRazorpay}
                  disabled={isVerifyingPayment || !isOnlinePaymentCompatible}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-primary hover:bg-primary/95 text-white font-black text-xs sm:text-sm shadow-md transition-all active:scale-95 disabled:opacity-60"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>
                    {!isOnlinePaymentCompatible
                      ? "Switch Browser to Pay Online"
                      : isVerifyingPayment
                      ? "Processing..."
                      : paymentStatus === "FAILED"
                      ? `Retry UPI Payment (${formatCurrency(order.total)})`
                      : `Pay Online via UPI (${formatCurrency(order.total)})`}
                  </span>
                </button>
              </div>
            </div>

            <div className="pt-2 border-t border-border/40 text-[11px] text-muted-foreground flex items-center justify-between flex-wrap gap-2">
              <span>Prefer cash? Show Token <strong>#{order.orderNumber}</strong> at the billing counter.</span>
              <button
                type="button"
                onClick={() => handleVerifyPayment(false)}
                disabled={isVerifyingPayment}
                className="inline-flex items-center gap-1 text-primary hover:underline font-semibold"
              >
                <RefreshCw className={`h-3 w-3 ${isVerifyingPayment ? "animate-spin" : ""}`} />
                <span>Check Status</span>
              </button>
            </div>
          </div>
        )}

        {/* Itemized Order Receipt */}
        <div className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-border/60 pb-3">
            <h3 className="text-sm font-bold text-foreground">What You Ordered</h3>
            <span className="text-xs text-muted-foreground font-semibold">
              {order.items.length} dishes
            </span>
          </div>

          <div className="space-y-3 divide-y divide-border/40">
            {order.items.map((item) => (
              <div key={item.id} className="pt-3 first:pt-0 flex items-start justify-between gap-3 text-xs">
                <div className="flex items-start gap-2.5">
                  <span className="h-5 w-5 rounded bg-secondary text-foreground font-black text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                    {item.quantity}x
                  </span>
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <DietBadge type={item.dietType} size="sm" />
                      <span className="font-bold text-foreground text-sm">
                        {item.name}
                      </span>
                    </div>

                    {item.selectedVariant && (
                      <span className="inline-block px-1.5 py-0.2 rounded bg-secondary text-[11px] font-semibold text-foreground mt-0.5">
                        Portion: {item.selectedVariant.name}
                      </span>
                    )}

                    {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium mt-0.5">
                        + {item.selectedAddOns.map((a) => a.name).join(", ")}
                      </p>
                    )}

                    {item.specialInstructions && (
                      <p className="text-[11px] text-primary italic mt-0.5">
                        Note: &quot;{item.specialInstructions}&quot;
                      </p>
                    )}
                  </div>
                </div>

                <span className="font-bold text-foreground shrink-0 text-xs">
                  {formatCurrency(item.price * item.quantity)}
                </span>
              </div>
            ))}
          </div>

          {/* Pricing Breakdown */}
          <div className="pt-3 border-t border-border/60 space-y-1.5 text-xs">
            {(order.tax > 0 || (order.packingCharges ?? 0) > 0 || order.total > order.subtotal) && (
              <div className="flex justify-between text-muted-foreground">
                <span>Item Subtotal:</span>
                <span>{formatCurrency(order.subtotal)}</span>
              </div>
            )}
            {((order.packingCharges ?? 0) > 0 || order.total - order.subtotal - order.tax > 0) && (
              <div className="flex justify-between text-primary font-medium">
                <span>Packing Charges (Parcel):</span>
                <span>{formatCurrency(order.packingCharges ?? Math.max(0, order.total - order.subtotal - order.tax))}</span>
              </div>
            )}
            {order.tax > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <span>GST:</span>
                <span>{formatCurrency(order.tax)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm font-black text-foreground pt-1.5 border-t border-border/40">
              <span>Total Amount:</span>
              <span className="text-primary font-black">{formatCurrency(order.total)}</span>
            </div>
          </div>
        </div>

        {/* Bottom Actions */}
        <div className="flex items-center gap-3">
          <Link
            href={`/table/${tableSlug}`}
            className="flex-1 flex items-center justify-center gap-2 h-11 rounded-2xl bg-primary text-primary-foreground text-xs font-bold shadow-xs hover:bg-primary/95 transition-all"
          >
            <Coffee className="h-4 w-4" />
            <span>Order More for {order.tableNumber}</span>
          </Link>
        </div>
      </main>

      <Footer />

      {showBrowserGuide && compatReport && (
        <BrowserWarningScreen
          report={compatReport}
          onContinueCounterOnly={() => setShowBrowserGuide(false)}
        />
      )}
    </div>
  );
}
