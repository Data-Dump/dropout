import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  escapeLikePattern,
  isValidUuid,
  sanitizeImageUrl,
  sanitizePhone,
  sanitizeText,
} from "../src/lib/security/sanitize.ts";

describe("Security sanitization & injection guards", () => {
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

  it("blocks javascript:/data:/vbscript: image URLs and strips HTML/control chars", () => {
    assert.equal(sanitizeImageUrl("javascript:alert(1)"), "/logo.png");
    assert.equal(sanitizeImageUrl("DATA:text/html,<script>"), "/logo.png");
    assert.equal(sanitizeImageUrl("https://cdn.example.com/food.jpg"), "https://cdn.example.com/food.jpg");
    assert.equal(sanitizeImageUrl("/images/menu/chai.jpg"), "/images/menu/chai.jpg");

    assert.equal(sanitizeText("<script>alert(1)</script>Hello\u0000"), "scriptalert(1)/scriptHello");
    assert.equal(sanitizePhone("+91 98765-43210"), "919876543210");
  });
});
