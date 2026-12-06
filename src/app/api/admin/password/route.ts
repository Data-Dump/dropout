import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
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

interface PasswordUpdateBody {
  targetAccount?: "superadmin" | "kitchen";
  currentPassword?: string;
  newPassword?: string;
}

export async function POST(req: NextRequest) {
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
      return NextResponse.json(
        { error: "Forbidden: Only SuperAdmin can update passwords" },
        { status: 403 }
      );
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`admin-password-update:${ip}`, 8, 10 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many password change attempts. Please wait a few minutes." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const body = (await req.json()) as PasswordUpdateBody;
    const targetAccount = body?.targetAccount === "kitchen" ? "kitchen" : "superadmin";
    const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword.trim() : "";
    const newPassword = typeof body?.newPassword === "string" ? body.newPassword.trim() : "";

    if (!currentPassword) {
      return NextResponse.json(
        { error: "Current SuperAdmin password is required." },
        { status: 400 }
      );
    }

    if (newPassword.length < 8 || newPassword.length > 128) {
      return NextResponse.json(
        { error: "New password must be between 8 and 128 characters." },
        { status: 400 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const supabaseAdmin = getSupabaseAdminClient();

    if (!supabaseUrl || !anonKey || !supabaseAdmin) {
      return NextResponse.json(
        { error: "Supabase Auth admin service is not configured on the server." },
        { status: 503 }
      );
    }

    // 1. Re-authenticate the signed-in SuperAdmin against Supabase Auth before changing any password
    const publicClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const superadminEmail = (
      session.email ||
      process.env.SUPERADMIN_EMAIL ||
      "superadmin@dropoutcafe.in"
    )
      .trim()
      .toLowerCase();

    const { data: verifyData, error: verifyErr } = await publicClient.auth.signInWithPassword({
      email: superadminEmail,
      password: currentPassword,
    });

    if (verifyErr || !verifyData?.user) {
      return NextResponse.json(
        { error: "Current SuperAdmin password is incorrect." },
        { status: 401 }
      );
    }

    // 2. Resolve target Supabase Auth user ID
    let targetUserId: string | null = null;
    let targetEmail: string | null = null;

    if (targetAccount === "superadmin") {
      targetUserId = verifyData.user.id;
      targetEmail = verifyData.user.email || superadminEmail;
    } else {
      const defaultKitchenEmail = (
        process.env.KITCHEN_EMAIL || "kitchen@dropoutcafe.in"
      )
        .trim()
        .toLowerCase();

      const { data: kitchenProfiles } = await supabaseAdmin
        .from("profiles")
        .select("id, email, role, is_active")
        .in("role", ["kitchen", "head_chef", "barista"])
        .eq("is_active", true)
        .limit(5);

      if (Array.isArray(kitchenProfiles) && kitchenProfiles.length > 0) {
        const preferred =
          kitchenProfiles.find((p) => p.email?.toLowerCase() === defaultKitchenEmail) ||
          kitchenProfiles[0];
        targetUserId = preferred.id;
        targetEmail = preferred.email || defaultKitchenEmail;
      }

      if (!targetUserId) {
        const { data: usersPage } = await supabaseAdmin.auth.admin.listUsers({
          page: 1,
          perPage: 200,
        });
        const matched = (usersPage?.users || []).find(
          (u) => u.email?.toLowerCase() === defaultKitchenEmail
        );
        if (matched) {
          targetUserId = matched.id;
          targetEmail = matched.email || defaultKitchenEmail;
        }
      }
    }

    if (!targetUserId) {
      return NextResponse.json(
        { error: `Could not locate ${targetAccount} user account in Supabase Auth.` },
        { status: 404 }
      );
    }

    // 3. Update password directly inside Supabase Auth
    const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
      password: newPassword,
    });

    if (updateErr) {
      console.error("Supabase Auth password update error:", updateErr.message);
      return NextResponse.json(
        { error: safeServerError(updateErr, "Failed to update password in Supabase Auth.") },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      targetAccount,
      email: targetEmail,
      message:
        targetAccount === "kitchen"
          ? "Kitchen login password updated in Supabase Auth."
          : "SuperAdmin password updated in Supabase Auth.",
    });
  } catch (err: unknown) {
    console.error("Admin Password Update Error:", err);
    return NextResponse.json(
      { error: safeServerError(err, "Failed to update password") },
      { status: 500 }
    );
  }
}
