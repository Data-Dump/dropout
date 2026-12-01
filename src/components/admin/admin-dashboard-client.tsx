"use client";

import React, { useState, useEffect } from "react";
import { AdminAuthGate } from "@/components/admin/admin-auth-gate";
import { AdminLayout } from "@/components/admin/admin-layout";
import { OverviewView } from "@/components/admin/views/overview-view";
import { LiveOrdersView } from "@/components/admin/views/live-orders-view";
import { MenuManagementView } from "@/components/admin/views/menu-management-view";
import { CategoriesView } from "@/components/admin/views/categories-view";
import { TableManagementView } from "@/components/admin/views/table-management-view";
import { QRCodesView } from "@/components/admin/views/qr-codes-view";
import { PaymentsView } from "@/components/admin/views/payments-view";
import { SalesReportsView } from "@/components/admin/views/sales-reports-view";
import { FeedbackView } from "@/components/admin/views/feedback-view";
import { SettingsView } from "@/components/admin/views/settings-view";
import { QRGeneratorDialog } from "@/components/admin/qr-generator-dialog";
import { useRestaurant } from "@/lib/store/restaurant-store";
import { TableState } from "@/types";

export function AdminDashboardClient({
  serverRole,
}: {
  serverRole: "superadmin" | "kitchen";
}) {
  const { isAdminAuthenticated, adminRole, isAuthChecking } = useRestaurant();
  const [activeTab, setActiveTab] = useState<string>(
    serverRole === "kitchen" ? "orders" : "overview"
  );
  const [selectedTableForQR, setSelectedTableForQR] = useState<TableState | null>(null);
  const [qrModalOpen, setQrModalOpen] = useState(false);

  const effectiveRole = adminRole || serverRole;

  useEffect(() => {
    if (effectiveRole === "kitchen") {
      setActiveTab("orders");
    }
  }, [effectiveRole]);

  // If user logged out on client before server refresh finishes, lock immediately
  if (!isAuthChecking && !isAdminAuthenticated) {
    return <AdminAuthGate />;
  }

  const handleOpenQR = (table: TableState) => {
    setSelectedTableForQR(table);
    setQrModalOpen(true);
  };

  return (
    <AdminLayout
      activeTab={effectiveRole === "kitchen" ? "orders" : activeTab}
      onTabChange={setActiveTab}
    >
      {/* Kitchen role can ONLY access upcoming and live orders */}
      {effectiveRole === "kitchen" ? (
        <LiveOrdersView />
      ) : (
        <>
          {activeTab === "overview" && <OverviewView onNavigateTab={setActiveTab} />}
          {activeTab === "orders" && <LiveOrdersView />}
          {activeTab === "menu" && <MenuManagementView />}
          {activeTab === "categories" && <CategoriesView />}
          {activeTab === "tables" && <TableManagementView onOpenQR={handleOpenQR} />}
          {activeTab === "qr_codes" && <QRCodesView />}
          {activeTab === "payments" && <PaymentsView />}
          {activeTab === "reports" && <SalesReportsView />}
          {activeTab === "feedback" && <FeedbackView />}
          {activeTab === "settings" && <SettingsView />}
        </>
      )}

      <QRGeneratorDialog
        table={selectedTableForQR}
        open={qrModalOpen}
        onOpenChange={setQrModalOpen}
      />
    </AdminLayout>
  );
}
