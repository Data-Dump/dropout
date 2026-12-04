"use client";

import React, { useEffect, useState, useCallback } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  BrowserCompatibilityReport,
  buildAndroidChromeIntentUrl,
  buildIosSafariAttemptUrl,
  probeCurrentBrowser,
} from "@/lib/browser/compatibility";
import {
  AlertTriangle,
  Copy,
  Check,
  ExternalLink,
  Share,
  ShieldAlert,
  Smartphone,
} from "lucide-react";
import { toast } from "sonner";

export function useBrowserCompatibility() {
  const [report, setReport] = useState<BrowserCompatibilityReport | null>(null);

  useEffect(() => {
    setReport(probeCurrentBrowser());
  }, []);

  const refresh = useCallback((extra?: { razorpayBlocked?: boolean }) => {
    const next = probeCurrentBrowser(extra);
    setReport(next);
    return next;
  }, []);

  return { report, refresh };
}

async function copyUrlWithFallback(url: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      // Fallback below for restricted WebViews
    }
  }
  if (typeof document !== "undefined") {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = url;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

interface BrowserWarningScreenProps {
  report: BrowserCompatibilityReport;
  onContinueCounterOnly?: () => void;
  title?: string;
}

export function BrowserWarningScreen({
  report,
  onContinueCounterOnly,
  title = "Your browser may not support online payments!",
}: BrowserWarningScreenProps) {
  const [copied, setCopied] = useState(false);
  const [showManualIosSteps, setShowManualIosSteps] = useState(false);
  const [showManualAndroidSteps, setShowManualAndroidSteps] = useState(false);

  const currentUrl = typeof window !== "undefined" ? window.location.href : "";

  const handleOpenChromeAndroid = () => {
    if (!currentUrl) return;
    const intentUrl = buildAndroidChromeIntentUrl(currentUrl);
    setShowManualAndroidSteps(false);

    try {
      window.location.href = intentUrl;
    } catch {
      setShowManualAndroidSteps(true);
    }

    // If WebView blocks intent:// and user stays on page after 1.1s, reveal manual tip
    window.setTimeout(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        setShowManualAndroidSteps(true);
      }
    }, 1100);
  };

  const handleOpenSafariIos = () => {
    if (!currentUrl) return;
    setShowManualIosSteps(true);
    const safariUrl = buildIosSafariAttemptUrl(currentUrl);
    try {
      if (safariUrl !== currentUrl) {
        window.location.href = safariUrl;
      }
    } catch {
      // iOS in-app WebViews often block custom URL schemes; manual steps stay visible
    }
  };

  const handleCopyLink = async () => {
    if (!currentUrl) return;
    const ok = await copyUrlWithFallback(currentUrl);
    if (ok) {
      setCopied(true);
      toast.success("Website link copied! Paste it in Chrome or Safari.");
      window.setTimeout(() => setCopied(false), 3000);
    } else {
      toast.error("Please copy the URL from your browser bar.");
    }
  };

  return (
    <div
      role="dialog"
      aria-labelledby="browser-compat-heading"
      className="fixed inset-0 z-[100] overflow-y-auto overscroll-contain bg-[#FAF8F5] text-[#211D1A] flex items-center justify-center p-4 sm:p-6"
    >
      <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 sm:p-7 shadow-xl space-y-5">
        {/* Brand Header */}
        <div className="flex items-center justify-between border-b border-border/70 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="relative h-9 w-9 rounded-xl overflow-hidden bg-white border border-border/70 p-0.5 shadow-2xs shrink-0">
              <Image
                src="/logo.png"
                alt="DROPOUT Cafe"
                width={36}
                height={36}
                className="h-full w-full object-contain"
              />
            </div>
            <div className="leading-tight">
              <p className="font-extrabold text-sm tracking-tight text-foreground">DROPOUT</p>
              <p className="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase">
                Cafe &amp; Restro
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-300 px-2.5 py-1 text-[11px] font-bold text-amber-900">
            <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
            <span>Browser Check</span>
          </span>
        </div>

        {/* Warning Hero */}
        <div className="text-center space-y-2.5">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#C35B29]/10 text-[#C35B29] border border-[#C35B29]/20">
            <AlertTriangle className="h-7 w-7" />
          </div>
          <h1
            id="browser-compat-heading"
            className="text-xl sm:text-2xl font-black tracking-tight text-foreground leading-snug"
          >
            {title}
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            For a smooth ordering and payment experience, please open this website in your device&apos;s recommended browser.
          </p>
        </div>

        {/* Detected Compatibility Reasons */}
        {report.reasons.length > 0 && (
          <div className="rounded-2xl bg-[#FAF8F5] border border-border/80 p-3.5 space-y-1.5 text-left">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-muted-foreground">
              What we detected
            </p>
            <ul className="space-y-1 text-xs font-medium text-foreground/90">
              {report.reasons.map((reason, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#C35B29] shrink-0" />
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* OS-Specific Browser Actions */}
        <div className="space-y-2.5">
          {report.os === "android" && (
            <>
              <button
                type="button"
                onClick={handleOpenChromeAndroid}
                className="w-full min-h-[48px] rounded-xl bg-[#C35B29] hover:bg-[#b04f21] text-white font-black text-sm flex items-center justify-center gap-2 shadow-md transition-transform active:scale-[0.99]"
              >
                <ExternalLink className="h-4 w-4" />
                <span>Open in Chrome</span>
              </button>

              {showManualAndroidSteps && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
                  <p className="font-bold">If Chrome didn&apos;t launch automatically:</p>
                  <p>
                    Tap the <strong>⋮ (3 dots)</strong> menu at the top-right and select{" "}
                    <strong>&quot;Open in Chrome&quot;</strong>, or copy the link below and paste it into Chrome.
                  </p>
                </div>
              )}
            </>
          )}

          {report.os === "ios" && (
            <>
              <button
                type="button"
                onClick={handleOpenSafariIos}
                className="w-full min-h-[48px] rounded-xl bg-[#C35B29] hover:bg-[#b04f21] text-white font-black text-sm flex items-center justify-center gap-2 shadow-md transition-transform active:scale-[0.99]"
              >
                <ExternalLink className="h-4 w-4" />
                <span>Open in Safari</span>
              </button>

              <div
                className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                  showManualIosSteps
                    ? "border-amber-300 bg-amber-50 text-amber-950"
                    : "border-border/80 bg-secondary/40 text-foreground"
                }`}
              >
                <p className="font-bold flex items-center gap-1.5">
                  <Share className="h-3.5 w-3.5 text-[#C35B29] shrink-0" />
                  <span>How to open in Safari on iPhone:</span>
                </p>
                <p className="leading-relaxed">
                  Some iPhone apps block automatic switching. Tap the <strong>Share</strong> icon (or{" "}
                  <strong>•••</strong> menu) and select <strong>Open in Safari</strong>, or copy the link below.
                </p>
              </div>
            </>
          )}

          {report.os === "other" && (
            <div className="rounded-xl border border-border/80 bg-secondary/40 p-3 text-xs text-foreground flex items-start gap-2">
              <Smartphone className="h-4 w-4 text-[#C35B29] shrink-0 mt-0.5" />
              <span>
                Please open this link in an updated <strong>Google Chrome</strong>, <strong>Safari</strong>,{" "}
                <strong>Edge</strong>, or <strong>Firefox</strong> browser over HTTPS.
              </span>
            </div>
          )}

          {/* Universal Copy Website Link Fallback */}
          <button
            type="button"
            onClick={handleCopyLink}
            className="w-full min-h-[44px] rounded-xl border border-border bg-white hover:bg-secondary/60 text-foreground font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors active:scale-[0.99]"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 text-emerald-600" />
                <span>Link Copied!</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                <span>Copy Website Link</span>
              </>
            )}
          </button>
        </div>

        {/* Optional Counter-Only Escape Hatch Only When In-App Browser Has Functional Storage/JS */}
        {onContinueCounterOnly && report.canStillBrowseCounterOnly && (
          <div className="pt-2 border-t border-border/60 text-center">
            <button
              type="button"
              onClick={onContinueCounterOnly}
              className="text-xs font-semibold text-muted-foreground hover:text-foreground underline underline-offset-2"
            >
              Browse menu &amp; Pay at Counter only (Online UPI disabled)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Automatically checks customer browser compatibility on customer-facing routes.
 * Staff routes (/admin, /kitchen) are exempt.
 */
export function BrowserCompatibilityGuard() {
  const pathname = usePathname();
  const { report } = useBrowserCompatibility();
  const [dismissedForCounterOnly, setDismissedForCounterOnly] = useState(false);

  const isStaffRoute = pathname?.startsWith("/admin") || pathname?.startsWith("/kitchen");
  if (isStaffRoute || !report || report.isCompatible || dismissedForCounterOnly) {
    return null;
  }

  return (
    <BrowserWarningScreen
      report={report}
      onContinueCounterOnly={
        report.canStillBrowseCounterOnly
          ? () => setDismissedForCounterOnly(true)
          : undefined
      }
    />
  );
}
