import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  getStaffSessionFromRequest,
  isDirectBrowserDocumentRequest,
  directBrowserBlockedResponse,
  verifyStaffCsrfOrigin,
} from "@/lib/auth/staff-session";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { safeServerError, sanitizeText } from "@/lib/security/sanitize";
import { normalizeTableNumber } from "@/lib/utils";

export const dynamic = "force-dynamic";

function requireSuperAdmin(req: NextRequest): NextResponse | null {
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
  const rl = checkRateLimit(`tables-write:${ip}`, 60, 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }
  return null;
}

export async function GET(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ tables: [] });
    }

    const { data, error } = await supabaseAdmin
      .from("restaurant_tables")
      .select("table_number, qr_slug, capacity, is_active")
      .eq("is_active", true);

    if (error) {
      return NextResponse.json({ error: safeServerError(error, "Failed to load tables") }, { status: 500 });
    }

    const sorted = [...(data || [])].sort((a, b) => {
      const numA = parseInt(String(a.table_number).replace(/\D/g, "") || "0", 10);
      const numB = parseInt(String(b.table_number).replace(/\D/g, "") || "0", 10);
      if (numA && numB && numA !== numB) return numA - numB;
      return String(a.table_number).localeCompare(String(b.table_number));
    });

    return NextResponse.json({ tables: sorted });
  } catch (err: unknown) {
    console.error("Tables GET error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const authErr = requireSuperAdmin(req);
    if (authErr) return authErr;

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });
    }

    const body = await req.json();
    const rawTable = sanitizeText(body?.tableNumber, 30);
    const tableNumber = normalizeTableNumber(rawTable) || rawTable;
    const capacity = Math.max(1, Math.min(30, Number(body?.capacity) || 4));

    if (!tableNumber) {
      return NextResponse.json({ error: "tableNumber is required" }, { status: 400 });
    }

    const slug = tableNumber.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const { error } = await supabaseAdmin.from("restaurant_tables").upsert(
      {
        table_number: tableNumber,
        qr_slug: slug,
        capacity,
        status: "available",
        is_active: true,
      },
      { onConflict: "table_number" }
    );

    if (error) {
      return NextResponse.json({ error: safeServerError(error, "Failed to save table") }, { status: 500 });
    }

    return NextResponse.json({ success: true, tableNumber, capacity });
  } catch (err: unknown) {
    console.error("Tables POST error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const authErr = requireSuperAdmin(req);
    if (authErr) return authErr;

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });
    }

    const body = await req.json();
    const rawTable = sanitizeText(body?.tableNumber, 30);
    const tableNumber = normalizeTableNumber(rawTable) || rawTable;
    const capacity = Math.max(1, Math.min(30, Number(body?.capacity) || 4));

    if (!tableNumber) {
      return NextResponse.json({ error: "tableNumber is required" }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from("restaurant_tables")
      .update({ capacity, updated_at: new Date().toISOString() })
      .eq("table_number", tableNumber);

    if (error) {
      return NextResponse.json({ error: safeServerError(error, "Failed to update table") }, { status: 500 });
    }

    return NextResponse.json({ success: true, tableNumber, capacity });
  } catch (err: unknown) {
    console.error("Tables PATCH error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const authErr = requireSuperAdmin(req);
    if (authErr) return authErr;

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });
    }

    const { searchParams } = new URL(req.url);
    const rawTable = sanitizeText(searchParams.get("tableNumber"), 30);
    const tableNumber = normalizeTableNumber(rawTable) || rawTable;
    if (!tableNumber) {
      return NextResponse.json({ error: "tableNumber is required" }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from("restaurant_tables")
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq("table_number", tableNumber);

    if (error) {
      return NextResponse.json({ error: safeServerError(error, "Failed to deactivate table") }, { status: 500 });
    }

    return NextResponse.json({ success: true, tableNumber });
  } catch (err: unknown) {
    console.error("Tables DELETE error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}
