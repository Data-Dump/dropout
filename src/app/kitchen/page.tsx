import React from "react";
import { getStaffSessionFromCookies } from "@/lib/auth/staff-session";
import { AdminAuthGate } from "@/components/admin/admin-auth-gate";
import { KitchenDashboardClient } from "@/components/kitchen/kitchen-dashboard-client";

export const dynamic = "force-dynamic";

export default function KitchenPage() {
  const session = getStaffSessionFromCookies();

  if (!session) {
    return <AdminAuthGate defaultRole="Kitchen" />;
  }

  return <KitchenDashboardClient />;
}
