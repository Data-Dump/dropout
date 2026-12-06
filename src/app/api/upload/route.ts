import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getStaffSessionFromRequest, verifyStaffCsrfOrigin } from "@/lib/auth/staff-session";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { safeServerError, validateImageMagicBytes } from "@/lib/security/sanitize";

export const dynamic = "force-dynamic";

const MIME_EXTENSION_MAP: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

const ALLOWED_MIME_TYPES = new Set(Object.keys(MIME_EXTENSION_MAP));
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

export async function POST(req: NextRequest) {
  try {
    const csrfErr = verifyStaffCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const session = getStaffSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (session.role !== "superadmin") {
      return NextResponse.json({ error: "Forbidden: SuperAdmin access required" }, { status: 403 });
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`menu-upload:${ip}`, 20, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many uploads. Please wait a few minutes." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ error: "Supabase Storage not configured on server." }, { status: 500 });
    }

    const formData = await req.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No image file provided" }, { status: 400 });
    }

    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: "Invalid image format. Please select JPEG, PNG, WebP, or AVIF." },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { error: "Image exceeds maximum size of 5 MB." },
        { status: 400 }
      );
    }

    const extension = MIME_EXTENSION_MAP[file.type] || "jpg";
    const sanitizedName = file.name.replace(/\.[^/.]+$/, "").replace(/[^a-zA-Z0-9]/g, "-").toLowerCase().slice(0, 50) || "image";
    const filePath = `items/${Date.now()}-${sanitizedName}.${extension}`;

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (!validateImageMagicBytes(buffer, file.type)) {
      return NextResponse.json(
        { error: "File contents do not match a valid JPEG, PNG, WebP, or AVIF image." },
        { status: 400 }
      );
    }

    const { error: uploadError } = await supabaseAdmin.storage
      .from("menu-images")
      .upload(filePath, buffer, {
        contentType: file.type,
        cacheControl: "3600",
        upsert: false,
      });

    if (uploadError) {
      return NextResponse.json(
        { error: safeServerError(uploadError, "Upload to Supabase Storage failed.") },
        { status: 500 }
      );
    }

    const { data } = supabaseAdmin.storage.from("menu-images").getPublicUrl(filePath);

    return NextResponse.json({ success: true, publicUrl: data.publicUrl });
  } catch (err: unknown) {
    console.error("Image upload API error:", err);
    return NextResponse.json({ error: safeServerError(err, "Upload failed") }, { status: 500 });
  }
}
