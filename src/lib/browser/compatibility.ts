export type DeviceOS = "android" | "ios" | "other";

export interface BrowserCompatibilityChecks {
  es6Support: boolean;
  secureContext: boolean;
  requiredApis: boolean;
  cookiesEnabled: boolean;
  localStorageSupported: boolean;
  sessionStorageSupported: boolean;
  popupAndRedirectSupported: boolean;
  notInAppBrowser: boolean;
  modernBrowserSupported: boolean;
  razorpayCompatible: boolean;
}

export interface BrowserCompatibilityReport {
  isCompatible: boolean;
  os: DeviceOS;
  inAppBrowserName: string | null;
  isOutdatedBrowser: boolean;
  reasons: string[];
  checks: BrowserCompatibilityChecks;
  canStillBrowseCounterOnly: boolean;
}

export interface BrowserEnvironmentProbe {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  protocol: string;
  hostname: string;
  isSecureContext: boolean;
  isStandalonePwa?: boolean;
  cookieEnabled: boolean;
  cookieWritable?: boolean;
  localStorageWritable: boolean;
  sessionStorageWritable: boolean;
  hasEs6: boolean;
  hasRequiredApis: boolean;
  hasModernPlatformApis: boolean;
  hasPopupAndRedirectApis: boolean;
  razorpayBlocked?: boolean;
}

export function detectOperatingSystem(
  userAgent: string,
  platform = "",
  maxTouchPoints = 0
): DeviceOS {
  const ua = userAgent || "";
  if (/android/i.test(ua)) {
    return "android";
  }
  if (/iphone|ipad|ipod/i.test(ua)) {
    return "ios";
  }
  // iPadOS 13+ in Safari desktop mode reports Macintosh with touch points
  if (/macintosh|mac os x/i.test(`${ua} ${platform}`) && maxTouchPoints > 1) {
    return "ios";
  }
  return "other";
}

export function detectInAppBrowser(
  userAgent: string,
  os: DeviceOS,
  isStandalonePwa = false
): string | null {
  const ua = userAgent || "";

  if (/instagram/i.test(ua)) return "Instagram";
  if (/whatsapp/i.test(ua)) return "WhatsApp";
  if (/fban|fbav|fb_iab|fb4a|messengerforios/i.test(ua)) return "Facebook";
  if (/snapchat/i.test(ua)) return "Snapchat";
  if (/\btwitter\b/i.test(ua)) return "X (Twitter)";
  if (/linkedinapp/i.test(ua)) return "LinkedIn";
  if (/\bline\//i.test(ua)) return "LINE";
  if (/pinterest/i.test(ua)) return "Pinterest";
  if (/bytedancewebview|musical_ly|tiktok/i.test(ua)) return "TikTok";
  if (/micromessenger/i.test(ua)) return "WeChat";

  // Android embedded WebView token (; wv) without being standard standalone browser
  if (os === "android" && /;\s*wv\)|\bwv\b/i.test(ua)) {
    return "Android In-App Browser";
  }

  // Embedded iOS WKWebView / UIWebView omits "Safari/" and standalone browser markers (CriOS, FxiOS, etc.)
  if (os === "ios" && !isStandalonePwa) {
    const hasStandaloneMarker = /safari\/|crios\/|fxios\/|edgios\/|opios\/|duckduckgo\//i.test(ua);
    if (/applewebkit/i.test(ua) && !hasStandaloneMarker) {
      return "iOS In-App Browser";
    }
  }

  return null;
}

export function isLegacyBrowserUserAgent(userAgent: string): boolean {
  const ua = userAgent || "";
  if (!ua) return false;

  // Ancient/unsupported engines
  if (/msie\s|trident\/|opera mini|iemobile/i.test(ua)) {
    return true;
  }

  // Legacy Android OS (< 7.0 Nougat struggles with modern TLS/WebView/Razorpay)
  const androidVerMatch = ua.match(/Android\s+(\d+)(?:\.(\d+))?/i);
  if (androidVerMatch) {
    const major = parseInt(androidVerMatch[1], 10);
    if (!Number.isNaN(major) && major > 0 && major < 7) {
      return true;
    }
  }

  // Legacy iOS (< 13)
  const iosVerMatch = ua.match(/OS\s+(\d+)_(\d+)/i);
  if (/iphone|ipad|ipod/i.test(ua) && iosVerMatch) {
    const major = parseInt(iosVerMatch[1], 10);
    if (!Number.isNaN(major) && major > 0 && major < 13) {
      return true;
    }
  }

  // Very old Chromium/Chrome (< 80, released 2020)
  const chromeMatch = ua.match(/(?:Chrome|CriOS)\/(\d+)/i);
  if (chromeMatch) {
    const major = parseInt(chromeMatch[1], 10);
    if (!Number.isNaN(major) && major > 0 && major < 80) {
      return true;
    }
  }

  return false;
}

export function isLocalDevelopmentHost(hostname: string): boolean {
  const clean = (hostname || "").toLowerCase();
  return (
    clean === "localhost" ||
    clean === "127.0.0.1" ||
    clean === "[::1]" ||
    clean === "::1" ||
    clean.endsWith(".local")
  );
}

/**
 * Pure compatibility evaluation from feature probes + environment signals.
 */
export function evaluateBrowserCompatibility(
  probe: BrowserEnvironmentProbe
): BrowserCompatibilityReport {
  const os = detectOperatingSystem(
    probe.userAgent,
    probe.platform || "",
    probe.maxTouchPoints || 0
  );
  const inAppBrowserName = detectInAppBrowser(
    probe.userAgent,
    os,
    Boolean(probe.isStandalonePwa)
  );

  const localDev = isLocalDevelopmentHost(probe.hostname);
  const secureContext =
    localDev || (probe.protocol === "https:" && probe.isSecureContext !== false);

  const es6Support = Boolean(probe.hasEs6);
  const requiredApis = Boolean(probe.hasRequiredApis);
  const cookiesEnabled =
    probe.cookieEnabled && (probe.cookieWritable === undefined || probe.cookieWritable);
  const localStorageSupported = Boolean(probe.localStorageWritable);
  const sessionStorageSupported = Boolean(probe.sessionStorageWritable);
  const popupAndRedirectSupported = Boolean(probe.hasPopupAndRedirectApis);
  const notInAppBrowser = !inAppBrowserName;
  const isOutdatedBrowser = !probe.hasModernPlatformApis || !es6Support || isLegacyBrowserUserAgent(probe.userAgent);
  const modernBrowserSupported = !isOutdatedBrowser;

  const razorpayCompatible =
    es6Support &&
    secureContext &&
    requiredApis &&
    cookiesEnabled &&
    localStorageSupported &&
    sessionStorageSupported &&
    popupAndRedirectSupported &&
    notInAppBrowser &&
    modernBrowserSupported &&
    !probe.razorpayBlocked;

  const reasons: string[] = [];
  if (inAppBrowserName) {
    reasons.push(`Opened inside ${inAppBrowserName}, which often blocks UPI app redirects and payment popups.`);
  }
  if (!secureContext) {
    reasons.push("A secure HTTPS connection is required for online payments.");
  }
  if (!es6Support || isOutdatedBrowser) {
    reasons.push("Your current browser appears outdated and may not support Razorpay Checkout.");
  }
  if (!requiredApis) {
    reasons.push("Required modern web APIs (fetch / messaging / WebCrypto) are unavailable.");
  }
  if (!cookiesEnabled) {
    reasons.push("Cookies are disabled in your browser.");
  }
  if (!localStorageSupported || !sessionStorageSupported) {
    reasons.push("Browser storage (localStorage/sessionStorage) is blocked or unavailable.");
  }
  if (!popupAndRedirectSupported) {
    reasons.push("Popups or app redirects are blocked in this browser environment.");
  }
  if (probe.razorpayBlocked) {
    reasons.push("Razorpay Checkout script could not be loaded in this browser.");
  }

  return {
    isCompatible: razorpayCompatible,
    os,
    inAppBrowserName,
    isOutdatedBrowser,
    reasons,
    checks: {
      es6Support,
      secureContext,
      requiredApis,
      cookiesEnabled,
      localStorageSupported,
      sessionStorageSupported,
      popupAndRedirectSupported,
      notInAppBrowser,
      modernBrowserSupported,
      razorpayCompatible,
    },
    canStillBrowseCounterOnly:
      es6Support && requiredApis && localStorageSupported && !isOutdatedBrowser,
  };
}

function testWebStorage(storage: Storage | undefined): boolean {
  if (!storage) return false;
  try {
    const key = "__dropout_storage_test__";
    storage.setItem(key, "1");
    const val = storage.getItem(key);
    storage.removeItem(key);
    return val === "1";
  } catch {
    return false;
  }
}

function testCookieWrite(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const key = "__drp_ck_probe";
    document.cookie = `${key}=1; path=/; SameSite=Lax`;
    const ok = document.cookie.includes(`${key}=1`);
    document.cookie = `${key}=; path=/; max-age=0`;
    return ok;
  } catch {
    return false;
  }
}

/**
 * Probes live browser capabilities using feature detection on the client.
 */
export function probeCurrentBrowser(extra?: { razorpayBlocked?: boolean }): BrowserCompatibilityReport {
  if (typeof window === "undefined") {
    return evaluateBrowserCompatibility({
      userAgent: "",
      protocol: "https:",
      hostname: "localhost",
      isSecureContext: true,
      cookieEnabled: true,
      localStorageWritable: true,
      sessionStorageWritable: true,
      hasEs6: true,
      hasRequiredApis: true,
      hasModernPlatformApis: true,
      hasPopupAndRedirectApis: true,
    });
  }

  const nav = window.navigator;
  const hasEs6 =
    typeof Promise === "function" &&
    typeof Map === "function" &&
    typeof Set === "function" &&
    typeof Symbol === "function" &&
    typeof Object.assign === "function" &&
    typeof Object.fromEntries === "function" &&
    typeof Array.prototype.includes === "function" &&
    typeof URL === "function" &&
    typeof URLSearchParams === "function" &&
    typeof Intl !== "undefined" &&
    typeof Intl.NumberFormat === "function" &&
    typeof JSON !== "undefined" &&
    typeof JSON.parse === "function";

  const hasRequiredApis =
    typeof fetch === "function" &&
    typeof window.addEventListener === "function" &&
    typeof window.postMessage === "function" &&
    typeof document.querySelector === "function" &&
    typeof window.crypto !== "undefined" &&
    typeof window.crypto.getRandomValues === "function";

  const hasModernPlatformApis =
    typeof window.AbortController === "function" &&
    typeof window.IntersectionObserver === "function" &&
    typeof Promise.allSettled === "function" &&
    (typeof CSS === "undefined" || typeof CSS.supports !== "function" || CSS.supports("display", "grid"));

  const hasPopupAndRedirectApis =
    typeof window.open === "function" &&
    typeof window.location !== "undefined" &&
    typeof window.location.assign === "function";

  const isStandalonePwa =
    Boolean((nav as unknown as { standalone?: boolean }).standalone) ||
    Boolean(window.matchMedia?.("(display-mode: standalone)").matches);

  return evaluateBrowserCompatibility({
    userAgent: nav.userAgent || "",
    platform: nav.platform || "",
    maxTouchPoints: nav.maxTouchPoints || 0,
    protocol: window.location.protocol,
    hostname: window.location.hostname,
    isSecureContext: Boolean(window.isSecureContext),
    isStandalonePwa,
    cookieEnabled: Boolean(nav.cookieEnabled),
    cookieWritable: testCookieWrite(),
    localStorageWritable: testWebStorage(window.localStorage),
    sessionStorageWritable: testWebStorage(window.sessionStorage),
    hasEs6,
    hasRequiredApis,
    hasModernPlatformApis,
    hasPopupAndRedirectApis,
    razorpayBlocked: extra?.razorpayBlocked,
  });
}

/**
 * Builds an Android Chrome Intent URL to hand off from in-app browsers/WebViews.
 */
export function buildAndroidChromeIntentUrl(targetUrl: string): string {
  try {
    const parsed = new URL(targetUrl);
    const scheme = parsed.protocol.replace(":", "") || "https";
    const hostAndPath = `${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
    const fallback = encodeURIComponent(targetUrl);
    return `intent://${hostAndPath}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${fallback};end`;
  } catch {
    return targetUrl;
  }
}

/**
 * Builds an iOS Safari handoff URL (best-effort; blocked inside strict in-app WebViews like Instagram).
 */
export function buildIosSafariAttemptUrl(targetUrl: string): string {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return `x-safari-${targetUrl}`;
    }
    return targetUrl;
  } catch {
    return targetUrl;
  }
}
