import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  getStaffSessionFromRequest,
  isDirectBrowserDocumentRequest,
  directBrowserBlockedResponse,
  verifyStaffCsrfOrigin,
} from "@/lib/auth/staff-session";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { isValidUuid, safeServerError, sanitizeText } from "@/lib/security/sanitize";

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
  const rl = checkRateLimit(`categories-write:${ip}`, 60, 60 * 1000);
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
      return NextResponse.json({ categories: [] });
    }

    const { data, error } = await supabaseAdmin
      .from("menu_categories")
      .select("*")
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (error) {
      return NextResponse.json({ error: safeServerError(error, "Failed to fetch categories") }, { status: 500 });
    }

    const categories = (data || []).map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      description: c.description || undefined,
      icon: c.icon || undefined,
      displayOrder: c.display_order ?? 0,
    }));

    return NextResponse.json({ categories });
  } catch (err: unknown) {
    console.error("Categories GET error:", err);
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
    const name = sanitizeText(body?.name, 80);
    const slug = sanitizeText(body?.slug || name, 80)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

    if (!name || !slug) {
      return NextResponse.json({ error: "Category name and slug are required" }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin
      .from("menu_categories")
      .insert({
        name,
        slug,
        description: sanitizeText(body?.description, 250) || null,
        display_order: Math.max(0, Math.min(999, Number(body?.displayOrder) || 1)),
        is_active: true,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: safeServerError(error, "Failed to create category") }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      category: {
        id: data.id,
        name: data.name,
        slug: data.slug,
        description: data.description || undefined,
        icon: data.icon || undefined,
        displayOrder: data.display_order ?? 0,
      },
    });
  } catch (err: unknown) {
    console.error("Categories POST error:", err);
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

    // Batch reorder support
    if (Array.isArray(body?.reorder)) {
      for (const item of body.reorder as Array<{ id: string; displayOrder: number }>) {
        if (isValidUuid(item.id)) {
          await supabaseAdmin
            .from("menu_categories")
            .update({ display_order: Math.max(0, Math.min(999, Number(item.displayOrder) || 1)) })
            .eq("id", item.id);
        }
      }
      return NextResponse.json({ success: true });
    }

    const { id, ...updates } = body;
    if (!id || typeof id !== "string") {
      return NextResponse.json({ error: "Missing category id" }, { status: 400 });
    }

    if (isValidUuid(id)) {
      const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (updates.name !== undefined) {
        const cleanName = sanitizeText(updates.name, 80);
        if (!cleanName) return NextResponse.json({ error: "Category name cannot be empty" }, { status: 400 });
        payload.name = cleanName;
      }
      if (updates.slug !== undefined) {
        const cleanSlug = sanitizeText(updates.slug, 80)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");
        if (!cleanSlug) return NextResponse.json({ error: "Category slug cannot be empty" }, { status: 400 });
        payload.slug = cleanSlug;
      }
      if (updates.description !== undefined) payload.description = sanitizeText(updates.description, 250) || null;
      if (updates.displayOrder !== undefined) {
        payload.display_order = Math.max(0, Math.min(999, Number(updates.displayOrder) || 1));
      }

      const { error } = await supabaseAdmin
        .from("menu_categories")
        .update(payload)
        .eq("id", id);

      if (error) {
        return NextResponse.json({ error: safeServerError(error, "Failed to update category") }, { status: 500 });
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error("Categories PATCH error:", err);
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
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Missing category id" }, { status: 400 });
    }

    if (isValidUuid(id)) {
      const { error } = await supabaseAdmin.from("menu_categories").delete().eq("id", id);
      if (error) {
        return NextResponse.json({ error: safeServerError(error, "Failed to delete category") }, { status: 500 });
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error("Categories DELETE error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}
