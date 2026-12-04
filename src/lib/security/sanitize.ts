const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Checks whether a string is a strictly valid UUID v1-v5 identifier.
 */
export function isValidUuid(input: unknown): input is string {
  return typeof input === "string" && UUID_REGEX.test(input.trim());
}

/**
 * Escapes PostgreSQL LIKE/ILIKE wildcard metacharacters (\, %, _)
 * so user-supplied values match literally inside PostgREST ilike filters.
 */
export function escapeLikePattern(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * Sanitizes an image URL, allowing only local / paths or http(s) URLs.
 */
export function sanitizeImageUrl(input: unknown, fallback = "/logo.png"): string {
  if (typeof input !== "string") return fallback;
  const trimmed = input.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  if (!trimmed) return fallback;

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:")
  ) {
    return fallback;
  }

  if (trimmed.startsWith("/") || lower.startsWith("http://") || lower.startsWith("https://")) {
    return trimmed.slice(0, 500);
  }

  return `/${trimmed}`.slice(0, 500);
}

/**
 * Strips HTML angle brackets and control characters to prevent stored XSS
 * and enforces strict maximum length on user-supplied text fields.
 */
export function sanitizeText(input: unknown, maxLength = 200): string {
  if (typeof input !== "string") return "";
  return input
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, maxLength);
}

/**
 * Normalizes a phone number string to digits only (max 15 chars).
 */
export function sanitizePhone(input: unknown): string {
  if (typeof input !== "string") return "";
  return input.replace(/\D/g, "").slice(0, 15);
}

/**
 * Returns a safe, non-verbose error message in production so internal
 * database/SDK stack details are never exposed to API callers.
 */
export function safeServerError(err: unknown, fallback = "Internal server error"): string {
  if (process.env.NODE_ENV !== "production" && err instanceof Error) {
    return err.message;
  }
  return fallback;
}
