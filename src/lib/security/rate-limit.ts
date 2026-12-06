import { NextRequest } from "next/server";

interface RateLimitBucket {
  timestamps: number[];
}

const buckets = new Map<string, RateLimitBucket>();

export function getClientIp(req: NextRequest): string {
  const candidates = [
    req.headers.get("x-vercel-forwarded-for")?.split(",")[0],
    req.headers.get("cf-connecting-ip"),
    req.headers.get("x-real-ip"),
    req.headers.get("x-forwarded-for")?.split(",")[0],
  ];

  for (const raw of candidates) {
    const cleaned = (raw || "").trim().slice(0, 64);
    if (cleaned && /^[a-zA-Z0-9.:_-]+$/.test(cleaned)) {
      return cleaned;
    }
  }

  return "unknown";
}

/**
 * Lightweight sliding-window rate limiter for serverless API routes.
 */
export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const bucket = buckets.get(key) || { timestamps: [] };

  bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

  if (bucket.timestamps.length >= limit) {
    const oldest = bucket.timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, bucket);
    return { allowed: false, retryAfterSec };
  }

  bucket.timestamps.push(now);
  buckets.set(key, bucket);

  // Opportunistic cleanup to keep memory bounded
  if (buckets.size > 1000) {
    buckets.forEach((b, k) => {
      if (b.timestamps.every((ts) => ts <= cutoff)) {
        buckets.delete(k);
      }
    });
  }

  return { allowed: true, retryAfterSec: 0 };
}
