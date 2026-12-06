import crypto from "crypto";

export const STAFF_SESSION_COOKIE = "dropout_staff_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

export interface StaffSessionPayload {
  role: "superadmin" | "kitchen";
  email: string;
  exp: number;
}

function getSigningSecret(): Buffer {
  const dedicatedSecret = (process.env.STAFF_SESSION_SECRET || "").trim();
  const fallbackSecret = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const rawSecret = dedicatedSecret || fallbackSecret;

  if (rawSecret) {
    if (!dedicatedSecret && process.env.NODE_ENV === "production") {
      console.warn(
        "[Security] STAFF_SESSION_SECRET is not set; using key-derived fallback from SUPABASE_SERVICE_ROLE_KEY. Configure a dedicated STAFF_SESSION_SECRET in Vercel."
      );
    }
    return crypto
      .createHmac("sha256", rawSecret)
      .update("dropout-staff-session-v1")
      .digest();
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("STAFF_SESSION_SECRET must be configured in production.");
  }

  return crypto
    .createHmac("sha256", "dev-only-insecure-session-secret")
    .update("dropout-staff-session-v1")
    .digest();
}

function sign(data: string): string {
  return crypto
    .createHmac("sha256", getSigningSecret())
    .update(data)
    .digest("base64url");
}

export function createStaffSessionToken(payload: {
  role: "superadmin" | "kitchen";
  email: string;
}): string {
  const fullPayload: StaffSessionPayload = {
    role: payload.role,
    email: payload.email,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), "utf8").toString("base64url");
  const sig = sign(encoded);
  return `${encoded}.${sig}`;
}

export function verifyStaffSessionToken(token: string | undefined | null): StaffSessionPayload | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  try {
    const expectedSig = sign(encoded);
    const a = Buffer.from(providedSig, "utf8");
    const b = Buffer.from(expectedSig, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const decoded = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as StaffSessionPayload;

    if (
      !decoded ||
      (decoded.role !== "superadmin" && decoded.role !== "kitchen") ||
      typeof decoded.exp !== "number" ||
      decoded.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }

    return decoded;
  } catch {
    return null;
  }
}
