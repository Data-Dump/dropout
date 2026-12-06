import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  escapeLikePattern,
  isSameOriginRequest,
  isValidUuid,
  sanitizeImageUrl,
  sanitizePhone,
  sanitizeText,
  validateImageMagicBytes,
} from "../src/lib/security/sanitize.ts";
import {
  createStaffSessionToken,
  verifyStaffSessionToken,
} from "../src/lib/auth/session-token.ts";

describe("Security sanitization, auth & injection guards", () => {
  it("escapes PostgreSQL LIKE/ILIKE wildcards so wildcard inputs cannot match arbitrary tables", () => {
    assert.equal(escapeLikePattern("%"), "\\%");
    assert.equal(escapeLikePattern("Table_01%"), "Table\\_01\\%");
    assert.equal(escapeLikePattern("a\\b"), "a\\\\b");
  });

  it("strictly validates UUIDs rather than naive string length", () => {
    assert.equal(isValidUuid("12345678-1234-1234-1234-1234567890ab"), true);
    assert.equal(isValidUuid("not-a-valid-uuid-string-with-36-chars"), false);
    assert.equal(isValidUuid("'; DROP TABLE orders; --"), false);
    assert.equal(isValidUuid(null), false);
  });

  it("blocks javascript:/data:/vbscript: and protocol-relative image URLs and strips HTML/control chars", () => {
    assert.equal(sanitizeImageUrl("javascript:alert(1)"), "/logo.png");
    assert.equal(sanitizeImageUrl("DATA:text/html,<script>"), "/logo.png");
    assert.equal(sanitizeImageUrl("//evil.example/xss.png"), "/logo.png");
    assert.equal(sanitizeImageUrl("ftp://evil.example/a.png"), "/logo.png");
    assert.equal(sanitizeImageUrl("https://cdn.example.com/food.jpg"), "https://cdn.example.com/food.jpg");
    assert.equal(sanitizeImageUrl("/images/menu/chai.jpg"), "/images/menu/chai.jpg");

    assert.equal(sanitizeText("<script>alert(1)</script>Hello\u0000"), "scriptalert(1)/scriptHello");
    assert.equal(sanitizePhone("+91 98765-43210"), "919876543210");
  });

  it("validates image magic bytes and rejects disguised HTML/SVG payloads", () => {
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const fakeHtmlAsJpeg = Buffer.from("<html><script>alert(1)</script></html>");

    assert.equal(validateImageMagicBytes(validPng, "image/png"), true);
    assert.equal(validateImageMagicBytes(validJpeg, "image/jpeg"), true);
    assert.equal(validateImageMagicBytes(fakeHtmlAsJpeg, "image/jpeg"), false);
    assert.equal(validateImageMagicBytes(validPng, "image/jpeg"), false);
  });

  it("rejects cross-origin browser mutation requests and allows same-origin", () => {
    const crossOriginReq = new Request("https://dropout-pos.vercel.app/api/orders", {
      method: "PATCH",
      headers: {
        host: "dropout-pos.vercel.app",
        origin: "https://attacker.example",
      },
    });
    const sameOriginReq = new Request("https://dropout-pos.vercel.app/api/orders", {
      method: "PATCH",
      headers: {
        host: "dropout-pos.vercel.app",
        origin: "https://dropout-pos.vercel.app",
      },
    });

    assert.equal(isSameOriginRequest(crossOriginReq), false);
    assert.equal(isSameOriginRequest(sameOriginReq), true);
  });

  it("verifies signed staff session tokens and rejects tampered tokens", () => {
    const token = createStaffSessionToken({ role: "superadmin", email: "admin@dropoutcafe.in" });
    const verified = verifyStaffSessionToken(token);
    assert.equal(verified?.role, "superadmin");
    assert.equal(verified?.email, "admin@dropoutcafe.in");

    const [payload] = token.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({ role: "superadmin", email: "attacker@evil.com", exp: 9999999999 }),
      "utf8"
    ).toString("base64url");
    assert.equal(verifyStaffSessionToken(`${tamperedPayload}.${token.split(".")[1]}`), null);
    assert.equal(verifyStaffSessionToken(`${payload}.invalidsig`), null);
  });
});
