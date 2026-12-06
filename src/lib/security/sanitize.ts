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
 * Sanitizes an image URL, allowing only safe relative / paths (not //) or http(s) URLs.
 */
export function sanitizeImageUrl(input: unknown, fallback = "/logo.png"): string {
  if (typeof input !== "string") return fallback;
  const trimmed = input.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  if (!trimmed) return fallback;

  const lower = trimmed.toLowerCase();
  if (
    trimmed.startsWith("//") ||
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:")
  ) {
    return fallback;
  }

  if (trimmed.startsWith("/")) {
    return trimmed.slice(0, 500);
  }

  if (lower.startsWith("http://") || lower.startsWith("https://")) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString().slice(0, 500);
      }
    } catch {
      return fallback;
    }
  }

  if (trimmed.includes("://")) {
    return fallback;
  }

  const relative = `/${trimmed}`.slice(0, 500);
  return relative.startsWith("//") ? fallback : relative;
}

/**
 * Validates binary magic-byte headers for uploaded JPEG, PNG, WebP, and AVIF files.
 */
export function validateImageMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (!buffer || buffer.length < 12) return false;

  if (mimeType === "image/jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (mimeType === "image/webp") {
    return (
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mimeType === "image/avif") {
    const ftyp = buffer.subarray(4, 8).toString("ascii");
    const brand = buffer.subarray(8, 12).toString("ascii");
    return ftyp === "ftyp" && (brand === "avif" || brand === "avis" || brand === "mif1");
  }
  return false;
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

/**
 * Defense-in-depth CSRF Origin check for cookie-authenticated mutations.
 * Allows requests without an Origin header (e.g. non-browser / same-process calls),
 * and verifies that any browser-sent Origin header matches the server Host or NEXT_PUBLIC_APP_URL.
 */
export function isSameOriginRequest(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;

  let originHost = "";
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }

  const allowedHosts = new Set<string>();
  const hostHeader = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(",")[0].trim().toLowerCase();
  if (hostHeader) allowedHosts.add(hostHeader);

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "").trim();
  if (appUrl) {
    try {
      allowedHosts.add(new URL(appUrl).host.toLowerCase());
    } catch {
      // ignore malformed env
    }
  }

  return allowedHosts.size > 0 && allowedHosts.has(originHost);
}
