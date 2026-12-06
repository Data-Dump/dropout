import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  getStaffSessionFromRequest,
  isDirectBrowserDocumentRequest,
  directBrowserBlockedResponse,
  verifyStaffCsrfOrigin,
} from "@/lib/auth/staff-session";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { sanitizeText, safeServerError, isValidUuid } from "@/lib/security/sanitize";
import { normalizeTableNumber } from "@/lib/utils";

export const dynamic = "force-dynamic";

export interface FeedbackEntry {
  id: string;
  tableNumber: string;
  dishName: string;
  menuItemId?: string;
  rating: number;
  tags: string[];
  comment: string;
  isResolved: boolean;
  createdAt: string;
}

function requireSuperAdmin(req: NextRequest): NextResponse | null {
  const session = getStaffSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  if (session.role !== "superadmin") {
    return NextResponse.json({ error: "Forbidden: SuperAdmin access required" }, { status: 403 });
  }
  return null;
}

/**
 * POST /api/feedback
 * Public anonymous feedback submission from a guest's table.
 * Never collects or stores customer name, phone, email, or IP.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`feedback-submit:${ip}`, 10, 10 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many feedback submissions. Please wait a few minutes." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const body = await req.json();

    const rawTable = sanitizeText(body?.tableNumber, 30);
    const normalizedTable = normalizeTableNumber(rawTable) || rawTable || "General";

    const dishName = sanitizeText(body?.dishName, 120) || "Overall Experience";
    const menuItemId = sanitizeText(body?.menuItemId, 80) || null;
    const ratingNum = Math.round(Number(body?.rating));
    const comment = sanitizeText(body?.comment, 500);

    const rawTags: unknown[] = Array.isArray(body?.tags) ? body.tags : [];
    const tags = rawTags
      .slice(0, 6)
      .map((t) => sanitizeText(typeof t === "string" ? t : "", 40))
      .filter(Boolean);

    if (isNaN(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      return NextResponse.json(
        { error: "Please select a rating between 1 and 5 stars." },
        { status: 400 }
      );
    }

    if (!comment || comment.length < 2) {
      return NextResponse.json(
        { error: "Please write a brief feedback message." },
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({
        success: true,
        feedback: {
          id: `fb-${Date.now()}`,
          tableNumber: normalizedTable,
          dishName,
          menuItemId: menuItemId || undefined,
          rating: ratingNum,
          tags,
          comment,
          isResolved: false,
          createdAt: new Date().toISOString(),
        },
      });
    }

    const { data, error } = await supabaseAdmin
      .from("table_feedback")
      .insert({
        table_number: normalizedTable,
        dish_name: dishName,
        menu_item_id: menuItemId,
        rating: ratingNum,
        tags,
        comment,
        is_resolved: false,
      })
      .select()
      .single();

    if (error) {
      console.error("Error inserting feedback:", error);
      if (error.code === "42P01" || error.message?.includes("table_feedback")) {
        return NextResponse.json(
          { error: "Feedback table is not initialized yet in Supabase. Please run the feedback migration SQL." },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: safeServerError(error, "Failed to submit feedback") }, { status: 500 });
    }

    return NextResponse.json(
      {
        success: true,
        feedback: {
          id: data.id,
          tableNumber: data.table_number,
          dishName: data.dish_name,
          menuItemId: data.menu_item_id || undefined,
          rating: data.rating,
          tags: data.tags || [],
          comment: data.comment,
          isResolved: Boolean(data.is_resolved),
          createdAt: data.created_at,
        },
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    console.error("Feedback POST error:", err);
    return NextResponse.json({ error: safeServerError(err, "Failed to submit feedback") }, { status: 500 });
  }
}

/**
 * GET /api/feedback
 * SuperAdmin only: Lists all anonymous table feedback.
 */
export async function GET(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const authErr = requireSuperAdmin(req);
    if (authErr) return authErr;

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ feedback: [], needsMigration: false });
    }

    const { data, error } = await supabaseAdmin
      .from("table_feedback")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);

    if (error) {
      if (error.code === "42P01" || error.message?.includes("table_feedback")) {
        return NextResponse.json({ feedback: [], needsMigration: true });
      }
      return NextResponse.json({ error: safeServerError(error, "Failed to fetch feedback") }, { status: 500 });
    }

    const feedback: FeedbackEntry[] = (data || []).map((row) => ({
      id: row.id,
      tableNumber: row.table_number,
      dishName: row.dish_name,
      menuItemId: row.menu_item_id || undefined,
      rating: Number(row.rating),
      tags: Array.isArray(row.tags) ? row.tags : [],
      comment: row.comment,
      isResolved: Boolean(row.is_resolved),
      createdAt: row.created_at,
    }));

    return NextResponse.json({ feedback, needsMigration: false });
  } catch (err: unknown) {
    console.error("Feedback GET error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

/**
 * PATCH /api/feedback
 * SuperAdmin only: Mark feedback as reviewed/unresolved.
 */
export async function PATCH(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const csrfErr = verifyStaffCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const authErr = requireSuperAdmin(req);
    if (authErr) return authErr;

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ success: true });
    }

    const body = await req.json();

    if (body?.markAllResolved) {
      const { error } = await supabaseAdmin
        .from("table_feedback")
        .update({ is_resolved: true })
        .eq("is_resolved", false);

      if (error) {
        return NextResponse.json({ error: safeServerError(error, "Failed to update feedback") }, { status: 500 });
      }
      return NextResponse.json({ success: true });
    }

    const id = sanitizeText(body?.id, 80);
    if (!isValidUuid(id)) {
      return NextResponse.json({ error: "Valid feedback UUID id is required" }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from("table_feedback")
      .update({ is_resolved: Boolean(body?.isResolved) })
      .eq("id", id);

    if (error) {
      return NextResponse.json({ error: safeServerError(error, "Failed to update feedback") }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error("Feedback PATCH error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

/**
 * DELETE /api/feedback
 * SuperAdmin only: Deletes a feedback entry.
 */
export async function DELETE(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const csrfErr = verifyStaffCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const authErr = requireSuperAdmin(req);
    if (authErr) return authErr;

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ success: true });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id")?.trim();
    if (!isValidUuid(id)) {
      return NextResponse.json({ error: "Valid feedback UUID id is required" }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from("table_feedback")
      .delete()
      .eq("id", id);

    if (error) {
      return NextResponse.json({ error: safeServerError(error, "Failed to delete feedback") }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error("Feedback DELETE error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}
