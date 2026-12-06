import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@supabase/supabase-js";
import { attachStaffSessionCookie, createStaffSessionToken, verifyStaffCsrfOrigin } from "@/lib/auth/staff-session";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { safeServerError } from "@/lib/security/sanitize";

export const dynamic = "force-dynamic";

function normalizeRole(rawRole?: string | null): "superadmin" | "kitchen" | null {
  if (!rawRole) return null;
  const r = rawRole.trim().toLowerCase();
  if (r === "superadmin" || r === "admin" || r === "manager") return "superadmin";
  if (r === "kitchen" || r === "head_chef" || r === "barista") return "kitchen";
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const csrfErr = verifyStaffCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const ip = getClientIp(req);
    const rl = checkRateLimit(`admin-login:${ip}`, 10, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many login attempts. Please wait a few minutes and try again." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const body = await req.json();
    const rawAccount = (body?.account || body?.role || body?.username || "").trim().toLowerCase();
    const rawPassword = typeof body?.password === "string" ? body.password.trim() : "";

    if (!rawAccount || !rawPassword) {
      return NextResponse.json(
        { error: "Role/Email and password are required." },
        { status: 400 }
      );
    }

    const accountRl = checkRateLimit(`admin-login-acct:${ip}:${rawAccount.slice(0, 64)}`, 8, 5 * 60 * 1000);
    if (!accountRl.allowed) {
      return NextResponse.json(
        { error: "Too many login attempts for this account. Please wait a few minutes." },
        { status: 429, headers: { "Retry-After": String(accountRl.retryAfterSec) } }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !anonKey) {
      return NextResponse.json(
        { error: "Authentication service is not configured on the server." },
        { status: 503 }
      );
    }

    const requestedRole: "superadmin" | "kitchen" =
      rawAccount === "kitchen" || rawAccount.includes("kitchen") ? "kitchen" : "superadmin";

    const adminClient = getSupabaseAdminClient();
    const candidateEmails: string[] = [];

    if (rawAccount.includes("@")) {
      candidateEmails.push(rawAccount);
    } else {
      // Look up registered staff emails for the selected role from Supabase profiles table
      if (adminClient) {
        const targetProfileRoles =
          requestedRole === "kitchen"
            ? ["kitchen", "head_chef", "barista"]
            : ["superadmin", "admin", "manager"];

        const { data: profiles } = await adminClient
          .from("profiles")
          .select("email, is_active")
          .in("role", targetProfileRoles)
          .eq("is_active", true);

        if (Array.isArray(profiles)) {
          for (const p of profiles) {
            if (p.email && !candidateEmails.includes(p.email.toLowerCase())) {
              candidateEmails.push(p.email.toLowerCase());
            }
          }
        }
      }

      // Standard Supabase Auth email identifiers (passwords live strictly in Supabase Auth)
      const defaultEmail =
        requestedRole === "kitchen"
          ? (process.env.KITCHEN_EMAIL || "kitchen@dropoutcafe.in").trim().toLowerCase()
          : (process.env.SUPERADMIN_EMAIL || "superadmin@dropoutcafe.in").trim().toLowerCase();

      if (!candidateEmails.includes(defaultEmail)) {
        candidateEmails.push(defaultEmail);
      }
    }

    const publicClient = createClient(supabaseUrl, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    let signInUser: {
      id: string;
      email?: string;
      app_metadata?: Record<string, unknown>;
      user_metadata?: Record<string, unknown>;
    } | null = null;

    for (const email of candidateEmails) {
      const { data: signInData, error: signInError } = await publicClient.auth.signInWithPassword({
        email,
        password: rawPassword,
      });

      if (!signInError && signInData?.user) {
        signInUser = signInData.user;
        break;
      }
    }

    if (!signInUser) {
      return NextResponse.json(
        { error: "Invalid credentials. Verify your password in Supabase Auth." },
        { status: 401 }
      );
    }

    const userEmail = (signInUser.email || candidateEmails[0] || "").toLowerCase();
    let profileRole: "superadmin" | "kitchen" | null = null;
    let displayName: string | null = null;

    if (adminClient) {
      const { data: profile } = await adminClient
        .from("profiles")
        .select("role, full_name, is_active")
        .eq("id", signInUser.id)
        .maybeSingle();

      if (profile) {
        if (profile.is_active === false) {
          return NextResponse.json(
            { error: "This staff account has been disabled in Supabase." },
            { status: 403 }
          );
        }
        profileRole = normalizeRole(profile.role);
        displayName = profile.full_name || null;
      }
    }

    const appRole = normalizeRole(signInUser.app_metadata?.role as string | undefined);
    const metaRole = normalizeRole(signInUser.user_metadata?.role as string | undefined);
    const emailDerivedRole: "superadmin" | "kitchen" | null =
      userEmail === (process.env.KITCHEN_EMAIL || "kitchen@dropoutcafe.in").trim().toLowerCase()
        ? "kitchen"
        : userEmail === (process.env.SUPERADMIN_EMAIL || "superadmin@dropoutcafe.in").trim().toLowerCase()
        ? "superadmin"
        : null;

    const authoritativeRole = profileRole || appRole || metaRole || emailDerivedRole;

    if (!authoritativeRole) {
      return NextResponse.json(
        { error: "Account is not assigned a staff role (superadmin or kitchen) in Supabase." },
        { status: 403 }
      );
    }

    // Prevent Kitchen account from escalating to SuperAdmin
    if (requestedRole === "superadmin" && authoritativeRole !== "superadmin") {
      return NextResponse.json(
        { error: "Kitchen account cannot sign in as SuperAdmin." },
        { status: 403 }
      );
    }

    const sessionRole: "superadmin" | "kitchen" =
      requestedRole === "kitchen" ? "kitchen" : authoritativeRole;

    const resolvedName =
      displayName ||
      (signInUser.user_metadata?.name as string) ||
      (sessionRole === "kitchen" ? "Kitchen Display" : "SuperAdmin");

    const token = createStaffSessionToken({
      role: sessionRole,
      email: userEmail,
    });

    const response = NextResponse.json({
      success: true,
      user: {
        id: signInUser.id,
        email: userEmail,
        role: sessionRole,
        name: resolvedName,
      },
      role: sessionRole,
      message: `Authenticated as ${resolvedName}`,
    });
    attachStaffSessionCookie(response, token);

    return response;
  } catch (err: unknown) {
    console.error("Admin Login API Error:", err);
    return NextResponse.json({ error: safeServerError(err, "Authentication failed") }, { status: 500 });
  }
}
