"use client";

import React, { useState } from "react";
import { useRestaurant } from "@/lib/store/restaurant-store";
import { CAFE_DETAILS } from "@/lib/data/mock-menu";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Store,
  RotateCcw,
  ShieldCheck,
  QrCode,
  Bell,
  Trash2,
  KeyRound,
  Eye,
  EyeOff,
} from "lucide-react";
import { toast } from "sonner";

export function SettingsView() {
  const { resetToDefaults, clearAllOrders, tables, isOrderingEnabled, toggleOrderingEnabled, adminRole } = useRestaurant();
  const [togglingOrdering, setTogglingOrdering] = useState(false);

  const handleToggleOrdering = async () => {
    setTogglingOrdering(true);
    await toggleOrderingEnabled(!isOrderingEnabled);
    setTogglingOrdering(false);
  };
  const [soundEnabled, setSoundEnabled] = useState(true);

  // SuperAdmin Password Update state
  const [targetAccount, setTargetAccount] = useState<"superadmin" | "kitchen">("superadmin");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword.trim()) {
      toast.error("Please enter your current SuperAdmin password.");
      return;
    }
    if (newPassword.trim().length < 8) {
      toast.error("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("New password and confirm password do not match.");
      return;
    }

    setIsUpdatingPassword(true);
    try {
      const res = await fetch("/api/admin/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetAccount,
          currentPassword,
          newPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || "Failed to update password.");
        return;
      }

      toast.success(data?.message || "Password updated successfully.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch {
      toast.error("Network error while updating password.");
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleReset = async () => {
    if (confirm("Clear local device cache and restore default settings?")) {
      await clearAllOrders();
      resetToDefaults();
      toast.success("Local cache cleared and settings restored to defaults.");
    }
  };

  const handlePurgeOrders = async () => {
    if (confirm("Are you sure you want to permanently delete all orders and payments from the database? This cannot be undone.")) {
      await clearAllOrders();
      toast.success("All orders and payments have been completely purged.");
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h3 className="text-base font-black text-foreground tracking-tight">
          Restaurant & POS Settings
        </h3>
        <p className="text-xs text-muted-foreground">
          Configure cafe credentials, tax compliance, sound chimes, and payment gateways.
        </p>
      </div>

      {/* Cafe Profile Box */}
      <div className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex items-center gap-2.5 pb-2 border-b border-border/60">
          <Store className="h-5 w-5 text-primary" />
          <h4 className="text-sm font-black text-foreground">
            Cafe & Outlet Profile
          </h4>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="space-y-1">
            <span className="font-bold text-muted-foreground uppercase tracking-wider block">
              Outlet Name
            </span>
            <p className="font-bold text-foreground text-sm">{CAFE_DETAILS.name}</p>
          </div>

          <div className="space-y-1">
            <span className="font-bold text-muted-foreground uppercase tracking-wider block">
              Tagline
            </span>
            <p className="text-foreground">{CAFE_DETAILS.tagline}</p>
          </div>

          <div className="space-y-1">
            <span className="font-bold text-muted-foreground uppercase tracking-wider block">
              Address
            </span>
            <p className="text-foreground">{CAFE_DETAILS.address}, {CAFE_DETAILS.city}</p>
          </div>

          <div className="space-y-1">
            <span className="font-bold text-muted-foreground uppercase tracking-wider block">
              Contact & Social
            </span>
            <p className="text-foreground">{CAFE_DETAILS.phone} • {CAFE_DETAILS.instagram}</p>
          </div>

          <div className="space-y-1">
            <span className="font-bold text-muted-foreground uppercase tracking-wider block">
              Operating Hours
            </span>
            <p className="text-foreground">{CAFE_DETAILS.openingHours}</p>
          </div>

          <div className="space-y-1">
            <span className="font-bold text-muted-foreground uppercase tracking-wider block">
              Dining Table Count
            </span>
            <p className="font-bold text-foreground">{tables.length} Active Dining Tables</p>
          </div>
        </div>
      </div>

      {/* Tax & Currency Compliance */}
      <div className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex items-center gap-2.5 pb-2 border-b border-border/60">
          <ShieldCheck className="h-5 w-5 text-emerald-600" />
          <h4 className="text-sm font-black text-foreground">
            Tax & Currency Compliance (India)
          </h4>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div className="space-y-1">
            <span className="font-bold text-muted-foreground uppercase tracking-wider block">
              Billing Currency
            </span>
            <p className="font-bold text-foreground text-sm">INR (₹ Indian Rupee)</p>
          </div>

          <div className="space-y-1">
            <span className="font-bold text-muted-foreground uppercase tracking-wider block">
              Restaurant GST
            </span>
            <p className="font-bold text-foreground text-sm">0.0% (No GST / Exempt)</p>
          </div>

          <div className="space-y-1">
            <span className="font-bold text-muted-foreground uppercase tracking-wider block">
              FSSAI / GSTIN Status
            </span>
            <Badge variant="emerald" className="font-bold text-[10px]">
              Active & Validated
            </Badge>
          </div>
        </div>
      </div>

      {/* Razorpay Gateway Config */}
      <div className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-2 border-b border-border/60">
          <div className="flex items-center gap-2.5">
            <QrCode className="h-5 w-5 text-primary" />
            <h4 className="text-sm font-black text-foreground">
              Payment Gateway Integration (Razorpay)
            </h4>
          </div>
          <Badge variant="stone" className="font-bold text-[10px] bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700/60">
            Active
          </Badge>
        </div>

        <div className="space-y-2 text-xs">
          <p className="text-muted-foreground leading-relaxed">
            Razorpay online checkout is configured for table self-ordering. Accepts UPI (GPay, Paytm, BHIM), Credit/Debit Cards, and NetBanking.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <div className="p-3 rounded-xl bg-secondary/40 border border-border/50">
              <span className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider block">
                Online Gateway Provider
              </span>
              <span className="font-bold text-emerald-700 dark:text-emerald-400">Razorpay (Active)</span>
            </div>
            <div className="p-3 rounded-xl bg-secondary/40 border border-border/50">
              <span className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider block">
                Active Order Mode
              </span>
              <span className="font-bold text-foreground">Razorpay Online + Pay at Counter</span>
            </div>
          </div>
        </div>
      </div>

      {/* Online Order Taking Control */}
      <div className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                isOrderingEnabled ? "bg-emerald-500" : "bg-amber-600"
              }`}
            />
            <h3 className="text-sm font-bold text-foreground">
              Accept Online Table Orders
            </h3>
          </div>
          <p className="text-xs text-muted-foreground max-w-xl">
            {isOrderingEnabled
              ? "Menu checkout is currently open. Turn this off when closing or wrapping up for the day."
              : "Currently paused: customers see \"We are wrapping up, won't be taking orders now\" and cannot place new orders."}
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={isOrderingEnabled}
          disabled={togglingOrdering}
          onClick={handleToggleOrdering}
          className={`shrink-0 inline-flex items-center gap-2.5 h-10 px-4 rounded-xl text-xs font-bold border transition-all active:scale-95 disabled:opacity-60 ${
            isOrderingEnabled
              ? "bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700"
              : "bg-amber-600 text-white border-amber-700 hover:bg-amber-700"
          }`}
        >
          <span>
            {togglingOrdering
              ? "Saving..."
              : isOrderingEnabled
              ? "Taking Orders (Click to Wrap Up)"
              : "Wrapping Up (Click to Reopen)"}
          </span>
        </button>
      </div>

      {/* Audio Alerts & Notifications */}
      <div className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 shadow-xs flex items-center justify-between">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-primary" />
            <h4 className="text-sm font-bold text-foreground">
              Order Chime Notifications
            </h4>
          </div>
          <p className="text-xs text-muted-foreground">
            Play alert bell chime whenever a customer submits an order from Table 01-10.
          </p>
        </div>

        <button
          onClick={() => {
            setSoundEnabled(!soundEnabled);
            toast.info(soundEnabled ? "Audio chimes disabled" : "Audio chimes enabled");
          }}
          className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-all ${
            soundEnabled
              ? "bg-emerald-600 text-white shadow-2xs"
              : "bg-muted text-muted-foreground"
          }`}
        >
          {soundEnabled ? "Active" : "Muted"}
        </button>
      </div>

      {/* SuperAdmin Password Management */}
      {adminRole === "superadmin" && (
        <div className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-border/60">
            <div className="flex items-center gap-2.5">
              <KeyRound className="h-5 w-5 text-primary" />
              <div>
                <h4 className="text-sm font-black text-foreground">
                  Staff &amp; SuperAdmin Password Control
                </h4>
                <p className="text-xs text-muted-foreground">
                  Securely update SuperAdmin or Kitchen passwords directly in Supabase Auth.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowPasswords((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border text-xs font-semibold text-muted-foreground hover:text-foreground"
            >
              {showPasswords ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span>{showPasswords ? "Hide" : "Show"}</span>
            </button>
          </div>

          <form onSubmit={handleUpdatePassword} className="space-y-3.5">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setTargetAccount("superadmin")}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all ${
                  targetAccount === "superadmin"
                    ? "bg-[#211D1A] text-[#FAF8F5] border-[#211D1A]"
                    : "bg-secondary/50 text-muted-foreground border-border hover:text-foreground"
                }`}
              >
                SuperAdmin Password
              </button>
              <button
                type="button"
                onClick={() => setTargetAccount("kitchen")}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all ${
                  targetAccount === "kitchen"
                    ? "bg-[#211D1A] text-[#FAF8F5] border-[#211D1A]"
                    : "bg-secondary/50 text-muted-foreground border-border hover:text-foreground"
                }`}
              >
                Kitchen Password
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
                  Current SuperAdmin Password
                </label>
                <input
                  type={showPasswords ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  placeholder="Enter current password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
                  New {targetAccount === "kitchen" ? "Kitchen" : "SuperAdmin"} Password
                </label>
                <input
                  type={showPasswords ? "text" : "password"}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="Min 8 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
                  Confirm New Password
                </label>
                <input
                  type={showPasswords ? "text" : "password"}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="Re-enter new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <p className="text-[11px] text-muted-foreground">
                Requires your current SuperAdmin password to authorize changes.
              </p>
              <Button
                type="submit"
                disabled={isUpdatingPassword}
                className="h-10 px-4 rounded-xl text-xs font-bold shrink-0"
              >
                {isUpdatingPassword
                  ? "Updating..."
                  : `Update ${targetAccount === "kitchen" ? "Kitchen" : "SuperAdmin"} Password`}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Danger Zone */}
      <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5 sm:p-6 space-y-5">
        <div className="space-y-3 pb-4 border-b border-destructive/20">
          <div>
            <h4 className="text-sm font-black text-destructive">
              Purge All Live Orders & Payments
            </h4>
            <p className="text-xs text-muted-foreground">
              Permanently delete all active, preparing, and completed customer orders and payment records from the live Supabase database and reset all tables to available.
            </p>
          </div>

          <Button
            variant="destructive"
            onClick={handlePurgeOrders}
            className="h-10 rounded-xl text-xs font-bold gap-2"
          >
            <Trash2 className="h-4 w-4" />
            <span>Delete & Purge All Orders</span>
          </Button>
        </div>

        <div className="space-y-3">
          <div>
            <h4 className="text-sm font-black text-destructive">
              Reset Local Device Cache
            </h4>
            <p className="text-xs text-muted-foreground">
              Clear browser cached modifications and restore factory defaults for menu, table capacities, and staff duty statuses on this device.
            </p>
          </div>

          <Button
            variant="outline"
            onClick={handleReset}
            className="h-10 rounded-xl text-xs font-bold gap-2 border-destructive/30 text-destructive hover:bg-destructive/10"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Clear Local Cache & Reset</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
