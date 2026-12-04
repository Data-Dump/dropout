import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildAndroidChromeIntentUrl,
  buildIosSafariAttemptUrl,
  evaluateBrowserCompatibility,
  type BrowserEnvironmentProbe,
} from "../src/lib/browser/compatibility.ts";

function makeBaseProbe(overrides: Partial<BrowserEnvironmentProbe> = {}): BrowserEnvironmentProbe {
  return {
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
    protocol: "https:",
    hostname: "pos.dropoutcafe.in",
    isSecureContext: true,
    cookieEnabled: true,
    cookieWritable: true,
    localStorageWritable: true,
    sessionStorageWritable: true,
    hasEs6: true,
    hasRequiredApis: true,
    hasModernPlatformApis: true,
    hasPopupAndRedirectApis: true,
    ...overrides,
  };
}

describe("Browser compatibility scenarios (7-10 + security checks)", () => {
  it("Scenario 10a: allows modern Android Chrome cleanly", () => {
    const report = evaluateBrowserCompatibility(makeBaseProbe());
    assert.equal(report.isCompatible, true);
    assert.equal(report.os, "android");
    assert.equal(report.inAppBrowserName, null);
    assert.equal(report.isOutdatedBrowser, false);
    assert.equal(report.reasons.length, 0);
  });

  it("Scenario 10b: allows modern iPhone Safari cleanly", () => {
    const report = evaluateBrowserCompatibility(
      makeBaseProbe({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
      })
    );
    assert.equal(report.isCompatible, true);
    assert.equal(report.os, "ios");
    assert.equal(report.inAppBrowserName, null);
    assert.equal(report.reasons.length, 0);
  });

  it("Scenario 10c: allows modern iOS Chrome (CriOS) and localhost development HTTP", () => {
    const report = evaluateBrowserCompatibility(
      makeBaseProbe({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.6422.80 Mobile/15E148 Safari/604.1",
        protocol: "http:",
        hostname: "localhost",
        isSecureContext: false,
      })
    );
    assert.equal(report.isCompatible, true);
    assert.equal(report.os, "ios");
    assert.equal(report.inAppBrowserName, null);
  });

  it("Scenario 8a: blocks Instagram Android in-app browser and recommends Chrome", () => {
    const report = evaluateBrowserCompatibility(
      makeBaseProbe({
        userAgent:
          "Mozilla/5.0 (Linux; Android 13; SM-S918B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36 Instagram 321.0.0.34.111 Android (33/13)",
      })
    );
    assert.equal(report.isCompatible, false);
    assert.equal(report.os, "android");
    assert.equal(report.inAppBrowserName, "Instagram");
    assert.equal(report.checks.razorpayCompatible, false);

    const intentUrl = buildAndroidChromeIntentUrl("https://pos.dropoutcafe.in/table/table03");
    assert.match(
      intentUrl,
      /^intent:\/\/pos\.dropoutcafe\.in\/table\/table03#Intent;scheme=https;package=com\.android\.chrome;/
    );
  });

  it("Scenario 8b: blocks WhatsApp iOS in-app browser and recommends Safari", () => {
    const report = evaluateBrowserCompatibility(
      makeBaseProbe({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21E219 [WhatsApp/24.10.78]",
      })
    );
    assert.equal(report.isCompatible, false);
    assert.equal(report.os, "ios");
    assert.equal(report.inAppBrowserName, "WhatsApp");
    assert.equal(buildIosSafariAttemptUrl("https://pos.dropoutcafe.in/table/05"), "x-safari-https://pos.dropoutcafe.in/table/05");
  });

  it("Scenario 8c: blocks generic iOS embedded WKWebView missing Safari/ marker", () => {
    const report = evaluateBrowserCompatibility(
      makeBaseProbe({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
      })
    );
    assert.equal(report.isCompatible, false);
    assert.equal(report.os, "ios");
    assert.equal(report.inAppBrowserName, "iOS In-App Browser");
  });

  it("Scenario 7: blocks outdated Android browser via missing platform features and legacy UA", () => {
    const featureMissingReport = evaluateBrowserCompatibility(
      makeBaseProbe({
        hasModernPlatformApis: false,
      })
    );
    assert.equal(featureMissingReport.isCompatible, false);
    assert.equal(featureMissingReport.isOutdatedBrowser, true);
    assert.equal(featureMissingReport.os, "android");

    const legacyUaReport = evaluateBrowserCompatibility(
      makeBaseProbe({
        userAgent:
          "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/62.0.3202.84 Mobile Safari/537.36",
      })
    );
    assert.equal(legacyUaReport.isCompatible, false);
    assert.equal(legacyUaReport.isOutdatedBrowser, true);
  });

  it("Scenario 9: blocks outdated iPhone browser (iOS < 13 or missing ES6/APIs)", () => {
    const report = evaluateBrowserCompatibility(
      makeBaseProbe({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 11_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/11.0 Mobile/15E148 Safari/604.1",
        hasModernPlatformApis: false,
      })
    );
    assert.equal(report.isCompatible, false);
    assert.equal(report.os, "ios");
    assert.equal(report.isOutdatedBrowser, true);
  });

  it("Blocks non-HTTPS production origins and blocked cookies/storage", () => {
    const nonHttps = evaluateBrowserCompatibility(
      makeBaseProbe({
        protocol: "http:",
        hostname: "pos.dropoutcafe.in",
        isSecureContext: false,
      })
    );
    assert.equal(nonHttps.isCompatible, false);
    assert.equal(nonHttps.checks.secureContext, false);

    const noStorage = evaluateBrowserCompatibility(
      makeBaseProbe({
        localStorageWritable: false,
        cookieEnabled: false,
      })
    );
    assert.equal(noStorage.isCompatible, false);
    assert.equal(noStorage.checks.cookiesEnabled, false);
    assert.equal(noStorage.checks.localStorageSupported, false);
  });
});
