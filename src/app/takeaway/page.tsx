import type { Metadata } from "next";
import { CustomerMenuView } from "@/components/menu/customer-menu-view";

export const metadata: Metadata = {
  title: "Takeaway Order | DROPOUT Cafe & Restro",
  description:
    "Order takeaway from DROPOUT Cafe & Restro from anywhere with parcel charges included and instant UPI payment.",
};

export default function TakeawayPage() {
  return <CustomerMenuView mode="takeaway" />;
}
