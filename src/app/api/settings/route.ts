import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  getStaffSessionFromRequest,
  isDirectBrowserDocumentRequest,
  directBrowserBlockedResponse,
  verifyStaffCsrfOrigin,
} from "@/lib/auth/staff-session";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { safeServerError } from "@/lib/security/sanitize";

export const dynamic = "force-dynamic";

const DEFAULT_PAUSED_MESSAGE =
  "We are wrapping up for now and won't be taking online orders at the moment. Please check with our counter staff.";

export async function GET(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json(
        { isOrderingEnabled: true, pausedMessage: DEFAULT_PAUSED_MESSAGE },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const { data, error } = await supabaseAdmin
      .from("cafe_settings")
      .select("id, is_ordering_enabled")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.warn("Settings GET error:", error);
      return NextResponse.json(
        { isOrderingEnabled: true, pausedMessage: DEFAULT_PAUSED_MESSAGE },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const isOrderingEnabled = data ? data.is_ordering_enabled !== false : true;

    return NextResponse.json(
      {
        isOrderingEnabled,
        pausedMessage: DEFAULT_PAUSED_MESSAGE,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: unknown) {
    console.error("Settings GET error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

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
    const rl = checkRateLimit(`settings-patch:${ip}`, 30, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const body = await req.json();
    if (typeof body?.isOrderingEnabled !== "boolean") {
      return NextResponse.json({ error: "isOrderingEnabled boolean is required" }, { status: 400 });
    }

    const nextEnabled = body.isOrderingEnabled;
    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ success: true, isOrderingEnabled: nextEnabled });
    }

    const { data: existing } = await supabaseAdmin
      .from("cafe_settings")
      .select("id")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      const { error } = await supabaseAdmin
        .from("cafe_settings")
        .update({
          is_ordering_enabled: nextEnabled,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existing.id);

      if (error) {
        return NextResponse.json({ error: safeServerError(error, "Failed to update settings") }, { status: 500 });
      }
    } else {
      const { error } = await supabaseAdmin.from("cafe_settings").insert({
        cafe_name: "DROPOUT Cafe & Restro",
        is_ordering_enabled: nextEnabled,
      });

      if (error) {
        return NextResponse.json({ error: safeServerError(error, "Failed to update settings") }, { status: 500 });
      }
    }

    return NextResponse.json({
      success: true,
      isOrderingEnabled: nextEnabled,
      pausedMessage: DEFAULT_PAUSED_MESSAGE,
    });
  } catch (err: unknown) {
    console.error("Settings PATCH error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}
