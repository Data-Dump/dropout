import React from "react";
import { getStaffSessionFromCookies } from "@/lib/auth/staff-session";
import { AdminAuthGate } from "@/components/admin/admin-auth-gate";
import { AdminDashboardClient } from "@/components/admin/admin-dashboard-client";

export const dynamic = "force-dynamic";

export default function AdminDashboardPage() {
  const session = getStaffSessionFromCookies();

  if (!session) {
    return <AdminAuthGate defaultRole="SuperAdmin" />;
  }

  return <AdminDashboardClient serverRole={session.role} />;
}
