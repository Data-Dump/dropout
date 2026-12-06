"use client";

import React, { useEffect, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatCurrency, getItemParcelChargeRupees, TAKEAWAY_TABLE } from "@/lib/utils";
import { useRestaurant } from "@/lib/store/restaurant-store";
import { PaymentMethod } from "@/types";
import { initiateRazorpayPayment } from "@/lib/payments/razorpay-client";
import {
  BrowserWarningScreen,
  useBrowserCompatibility,
} from "@/components/common/browser-compatibility-guard";
import {
  CreditCard,
  CheckCircle2,
  MapPin,
  FileText,
  User,
  Phone,
  ArrowRight,
  ShieldCheck,
  Receipt,
  Ticket,
  AlertTriangle,
  Package,
} from "lucide-react";
import { toast } from "sonner";

interface CheckoutModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isTakeaway?: boolean;
}

export function CheckoutModal({ open, onOpenChange, isTakeaway = false }: CheckoutModalProps) {
  const router = useRouter();
  const {
    selectedTable,
    cart,
    cartSubtotal,
    cartTax,
    cartPackingCharges,
    cartTotal,
    placeOrder,
    updatePaymentStatus,
    isOrderingEnabled,
  } = useRestaurant();

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("upi_online");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showBrowserGuide, setShowBrowserGuide] = useState(false);

  const { report: compatReport, refresh: refreshCompat } = useBrowserCompatibility();
  const isOnlinePaymentCompatible = compatReport ? compatReport.isCompatible : true;
  const effectiveTable = isTakeaway ? TAKEAWAY_TABLE : selectedTable;

  useEffect(() => {
    if (isTakeaway) {
      if (paymentMethod !== "upi_online") {
        setPaymentMethod("upi_online");
      }
      return;
    }
    if (compatReport && !compatReport.isCompatible && paymentMethod === "upi_online") {
      setPaymentMethod("counter");
    }
  }, [compatReport, paymentMethod, isTakeaway]);

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOrderingEnabled) {
      toast.error("We are wrapping up for the day and won't be taking online orders right now.");
      return;
    }
    const activePaymentMethod: PaymentMethod = isTakeaway ? "upi_online" : paymentMethod;
    if (activePaymentMethod === "upi_online") {
      const latestCompat = refreshCompat();
      if (!latestCompat.isCompatible) {
        setShowBrowserGuide(true);
        toast.error("Online payment is unsupported in this browser. Open in Chrome or Safari.");
        return;
      }
    }
    if (!effectiveTable) {
      toast.error("Please select a dining table before placing your order.");
      return;
    }

    const trimmedName = customerName.trim();
    const cleanPhone = customerPhone.replace(/\D/g, "");

    if (!trimmedName) {
      toast.error("Please enter your name to proceed.");
      return;
    }

    if (cleanPhone.length < 10) {
      toast.error("Please enter a valid 10-digit mobile number to proceed.");
      return;
    }

    if (isSubmitting) return;

    setIsSubmitting(true);
    try {
      // Duplicate submission protection: unique client idempotency token
      const idempotencyKey = `drp_idem_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

      const order = await placeOrder({
        tableNumber: effectiveTable,
        paymentMethod: activePaymentMethod,
        customerName: trimmedName,
        customerPhone: cleanPhone,
        notes: notes.trim() || undefined,
        idempotencyKey,
      });

      // If paying Online via UPI
      if (activePaymentMethod === "upi_online") {
        toast.info("Opening secure UPI checkout...");

        await initiateRazorpayPayment({
          amountPaise: Math.round(cartTotal * 100),
          orderId: order.id,
          tableNumber: effectiveTable,
          customerName: trimmedName,
          customerPhone: cleanPhone,
          onSuccess: async () => {
            updatePaymentStatus(order.id, "PAID", { localOnly: true });
            toast.success(`Order #${order.orderNumber} paid & confirmed!`, {
              description: isTakeaway
                ? "Your food will be prepared & packed. Kindly collect on time so it stays fresh!"
                : `Delivering directly to ${order.tableNumber}`,
            });
            onOpenChange(false);
            router.push(`/order/${order.id}`);
          },
          onFailure: (errMsg) => {
            toast.error(`Payment not completed: ${errMsg}`, {
              description: `Your order #${order.orderNumber} is saved. You can pay at counter or retry.`,
            });
            onOpenChange(false);
            router.push(`/order/${order.id}`);
          },
          onDismiss: () => {
            toast.info(`Order #${order.orderNumber} placed (Pending Payment).`, {
              description: "You can pay online via UPI on the tracking page or at the counter.",
            });
            onOpenChange(false);
            router.push(`/order/${order.id}`);
          },
        });
        return;
      }

      // Pay at counter flow
      toast.success(`Order #${order.orderNumber} placed successfully!`, {
        description: isTakeaway
          ? "Takeaway pickup token ready. Kindly pay at the counter & collect on time."
          : `Delivering directly to ${order.tableNumber}`,
      });

      onOpenChange(false);
      router.push(`/order/${order.id}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to place order. Please try again.";
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!selectedTable || cart.length === 0) return null;

  const totalItemsCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg p-0 overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header with Table Number */}
        <DialogHeader className="p-5 pb-3 border-b border-border/80 bg-[#FAF8F5] shrink-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="relative h-7 w-7 rounded-lg overflow-hidden bg-white border border-border/70 p-0.5 shadow-2xs">
                <Image
                  src="/logo.png"
                  alt="DROPOUT Cafe"
                  width={28}
                  height={28}
                  className="h-full w-full object-contain"
                />
              </div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary text-primary-foreground font-black text-xs uppercase tracking-wider shadow-xs">
                {isTakeaway ? <Package className="h-3.5 w-3.5" /> : <MapPin className="h-3.5 w-3.5" />}
                {isTakeaway ? "Takeaway • Parcel" : selectedTable}
              </span>
            </div>
            <span className="text-xs text-muted-foreground font-semibold">
              {totalItemsCount} {totalItemsCount === 1 ? "Item" : "Items"}
            </span>
          </div>
          <DialogTitle className="text-xl font-black mt-2 tracking-tight text-foreground">
            {isTakeaway ? "Review & Place Takeaway Order" : "Review & Place Order"}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {isTakeaway
              ? "Your takeaway order will be packed fresh with parcel charges included."
              : `Your order will be prepared immediately for ${selectedTable}.`}
          </DialogDescription>
        </DialogHeader>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmitOrder} className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Order Items Summary Box */}
          <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-foreground uppercase tracking-wider">
              <Receipt className="h-3.5 w-3.5 text-primary" />
              <span>Order Summary</span>
            </div>

            <div className="space-y-2 divide-y divide-border/40 text-xs">
              {cart.map((item) => {
                const parcelCharge = !isTakeaway && item.isParcel
                  ? getItemParcelChargeRupees(
                      item.menuItem.name,
                      item.menuItem.categoryName,
                      item.menuItem.categoryId
                    ) * item.quantity
                  : 0;
                return (
                <div key={item.id} className="pt-2 first:pt-0 flex items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-foreground">
                        {item.quantity}x {item.menuItem.name}
                      </span>
                      {!isTakeaway && item.isParcel && (
                        <span className="px-1.5 py-0.5 rounded bg-primary/10 text-primary text-[10px] font-bold">
                          Parcel (+{formatCurrency(parcelCharge)})
                        </span>
                      )}
                    </div>
                    {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                      <p className="text-[11px] text-muted-foreground">
                        {item.selectedAddOns.map((a) => a.name).join(", ")}
                      </p>
                    )}
                    {item.specialInstructions && (
                      <p className="text-[11px] text-primary italic">
                        Note: &quot;{item.specialInstructions}&quot;
                      </p>
                    )}
                  </div>
                  <span className="font-bold text-foreground shrink-0">
                    {formatCurrency(item.unitPrice * item.quantity + parcelCharge)}
                  </span>
                </div>
                );
              })}
            </div>

            {/* Price breakdown */}
            <div className="pt-2.5 border-t border-border/70 space-y-1 text-xs">
              {(cartTax > 0 || cartPackingCharges > 0) && (
                <div className="flex justify-between text-muted-foreground">
                  <span>Subtotal</span>
                  <span>{formatCurrency(cartSubtotal)}</span>
                </div>
              )}
              {cartPackingCharges > 0 && (
                <div className="flex justify-between text-primary font-medium">
                  <span>
                    {isTakeaway ? "Takeaway Parcel Charge (Flat)" : "Packing Charges (Parcel)"}
                  </span>
                  <span className="font-bold">{formatCurrency(cartPackingCharges)}</span>
                </div>
              )}
              {cartTax > 0 && (
                <div className="flex justify-between text-muted-foreground">
                  <span>GST</span>
                  <span>{formatCurrency(cartTax)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-black text-foreground pt-1 border-t border-border/60">
                <span>Total Amount</span>
                <span className="text-primary text-base font-black">
                  {formatCurrency(cartTotal)}
                </span>
              </div>
            </div>
          </div>

          {/* Payment Method Selection */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
              {isTakeaway ? "Payment Option (Online Only)" : "Choose Payment Option"}
            </label>

            {compatReport && !isOnlinePaymentCompatible && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-bold">Online payments disabled in this browser</p>
                    <p className="text-[11px] text-amber-900">
                      {isTakeaway
                        ? `Open in ${compatReport.os === "android" ? "Chrome" : compatReport.os === "ios" ? "Safari" : "a recommended browser"} to complete online UPI payment for takeaway.`
                        : `Open in ${compatReport.os === "android" ? "Chrome" : compatReport.os === "ios" ? "Safari" : "a recommended browser"} for UPI, or use Pay at Counter.`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBrowserGuide(true)}
                  className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#C35B29] text-white font-bold text-[11px]"
                >
                  Fix Browser
                </button>
              </div>
            )}

            <div className={`grid grid-cols-1 ${isTakeaway ? "" : "sm:grid-cols-2"} gap-2.5`}>
              {/* Pay Online via UPI */}
              <button
                type="button"
                disabled={!isOnlinePaymentCompatible}
                onClick={() => setPaymentMethod("upi_online")}
                className={`flex flex-col p-3.5 rounded-xl border text-left transition-all relative disabled:opacity-50 disabled:cursor-not-allowed ${
                  paymentMethod === "upi_online"
                    ? "border-primary bg-primary/5 ring-1 ring-primary shadow-xs"
                    : "border-border/80 bg-card hover:bg-muted/40"
                }`}
              >
                <div className="flex items-center justify-between w-full mb-1">
                  <div className="flex items-center gap-1.5">
                    <CreditCard className="h-4 w-4 text-primary" />
                    <span className="font-bold text-xs sm:text-sm text-foreground">Pay Online via UPI</span>
                  </div>
                  {paymentMethod === "upi_online" ? (
                    <CheckCircle2 className="h-4 w-4 text-primary" />
                  ) : (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-300">
                      Fast
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  GPay, Paytm, PhonePe, BHIM & any UPI app.
                </p>
              </button>

              {/* Pay at Counter (Dine-in only; Takeaway requires online payment) */}
              {!isTakeaway && (
                <button
                  type="button"
                  onClick={() => setPaymentMethod("counter")}
                  className={`flex flex-col p-3.5 rounded-xl border text-left transition-all relative ${
                    paymentMethod === "counter"
                      ? "border-primary bg-primary/5 ring-1 ring-primary shadow-xs"
                      : "border-border/80 bg-card hover:bg-muted/40"
                  }`}
                >
                  <div className="flex items-center justify-between w-full mb-1">
                    <div className="flex items-center gap-1.5">
                      <Ticket className="h-4 w-4 text-primary" />
                      <span className="font-bold text-xs sm:text-sm text-foreground">Pay at Counter</span>
                    </div>
                    {paymentMethod === "counter" && (
                      <CheckCircle2 className="h-4 w-4 text-primary" />
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Get Token number. Pay via Cash or UPI at the billing desk.
                  </p>
                </button>
              )}
            </div>
          </div>

          {/* Customer Details (Mandatory) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                Guest Info <span className="text-destructive font-black">*</span>
              </label>
              <span className="text-[10px] text-destructive font-bold bg-destructive/10 px-2 py-0.5 rounded-full">
                Required to Order
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="relative">
                <User className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  type="text"
                  required
                  placeholder="Your Name *"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background pl-8 pr-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
              <div className="relative">
                <Phone className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  type="tel"
                  required
                  maxLength={10}
                  placeholder="10-Digit Mobile Number *"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                  className="w-full rounded-xl border border-input bg-background pl-8 pr-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
            </div>
          </div>

          {/* Kitchen / Dining Notes */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
              <FileText className="h-3.5 w-3.5 text-muted-foreground" />
              <span>{isTakeaway ? "Pickup / Kitchen Notes (Optional)" : "Dining Notes / Request (Optional)"}</span>
            </div>
            <input
              type="text"
              placeholder={
                isTakeaway
                  ? "e.g. Pickup in 15 mins, extra ketchup, less spicy..."
                  : "e.g. Please bring glasses with water, dining with kids..."
              }
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>

          {/* Verification / Preparation notice */}
          <div className="p-3 rounded-xl bg-secondary/50 border border-border/70 text-xs flex items-center gap-2.5">
            {paymentMethod === "upi_online" ? (
              <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : (
              <Ticket className="h-4 w-4 text-primary shrink-0" />
            )}
            <p className="text-[11px] text-muted-foreground">
              {paymentMethod === "counter"
                ? isTakeaway
                  ? "You will get a Takeaway Pickup Token. Show it at the counter and pay via Cash or UPI when picking up your parcel."
                  : "You will get a Dining Token. Show it at the counter and pay via Cash or UPI so cooking can begin."
                : "Pay online via UPI for instant verification and direct routing to the kitchen."}
            </p>
          </div>

          {/* Polite Takeaway Pickup Notice */}
          {isTakeaway && (
            <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-xs flex items-start gap-2.5">
              <Package className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
              <p className="text-[11px] text-amber-950 leading-relaxed">
                <strong>Friendly Pickup Note:</strong> Your food will be freshly prepared, packed, and placed at our counter. We kindly request you to collect it on time — DROPOUT Cafe cannot be held responsible for temperature or quality changes if pickup is delayed.
              </p>
            </div>
          )}

          {/* Wrapping Up Notice */}
          {!isOrderingEnabled && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-950">
              We are wrapping up for the day and won&apos;t be taking online orders right now. Please check with our counter staff.
            </div>
          )}

          {/* Submit Button */}
          <div className="pt-2">
            <Button
              type="submit"
              disabled={isSubmitting || !isOrderingEnabled}
              className="w-full h-12 text-sm font-black gap-2 rounded-xl shadow-md"
            >
              {!isOrderingEnabled ? (
                <span>Orders Paused — Wrapping Up</span>
              ) : isSubmitting ? (
                <>
                  <span className="h-4 w-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Processing Checkout...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  <span>
                    {paymentMethod === "upi_online"
                      ? `Pay Online via UPI (${formatCurrency(cartTotal)})`
                      : `Confirm & Pay at Counter (${formatCurrency(cartTotal)})`}
                  </span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>

    {showBrowserGuide && compatReport && (
      <BrowserWarningScreen
        report={compatReport}
        onContinueCounterOnly={() => setShowBrowserGuide(false)}
      />
    )}
    </>
  );
}
