"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Navbar } from "@/components/common/navbar";
import { Footer } from "@/components/common/footer";
import { MenuItemCard } from "@/components/menu/menu-item-card";
import { MenuItemModal } from "@/components/menu/menu-item-modal";
import { CartDrawer } from "@/components/menu/cart-drawer";
import { CheckoutModal } from "@/components/checkout/checkout-modal";
import { TableSelectorModal } from "@/components/common/table-selector-modal";
import { useRestaurant } from "@/lib/store/restaurant-store";
import { DietType, MenuItem } from "@/types";
import { formatCurrency, isTakeawayTable } from "@/lib/utils";
import { Search, ArrowRight, Coffee, X, Package } from "lucide-react";

interface CustomerMenuViewProps {
  mode?: "dine_in" | "takeaway";
}

export function CustomerMenuView({ mode = "dine_in" }: CustomerMenuViewProps) {
  const isTakeaway = mode === "takeaway";
  const {
    menuItems,
    categories,
    selectedTable,
    setSelectedTable,
    cart,
    setAllCartItemsParcel,
    cartCount,
    cartTotal,
    isOrderingEnabled,
  } = useRestaurant();

  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [tableModalOpen, setTableModalOpen] = useState(false);
  const [activeItem, setActiveItem] = useState<MenuItem | null>(null);
  const [itemModalOpen, setItemModalOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [selectedDiet, setSelectedDiet] = useState<DietType | "all">("all");

  // Keep Takeaway cart items automatically marked with parcel charges; reset stale Takeaway label on Dine-In
  useEffect(() => {
    if (isTakeaway) {
      if (cart.some((item) => !item.isParcel)) {
        setAllCartItemsParcel(true);
      }
    } else if (isTakeawayTable(selectedTable)) {
      setSelectedTable(null);
    }
  }, [isTakeaway, cart, selectedTable, setAllCartItemsParcel, setSelectedTable]);

  const filteredItems = useMemo(() => {
    return menuItems
      .filter((item) => {
        if (selectedCategory !== "all") {
          const matchesCategory =
            item.categoryId === selectedCategory ||
            (selectedCategory === "cat-combos" &&
              (item.categoryId === "c0000000-0000-0000-0000-000000000001" ||
                item.categoryName?.toLowerCase().includes("combo"))) ||
            (selectedCategory === "c0000000-0000-0000-0000-000000000001" &&
              (item.categoryId === "cat-combos" ||
                item.categoryName?.toLowerCase().includes("combo")));
          if (!matchesCategory) return false;
        }
        if (selectedDiet !== "all" && item.dietType !== selectedDiet) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          return (
            item.name.toLowerCase().includes(q) ||
            item.description.toLowerCase().includes(q) ||
            item.tags?.some((t) => t.toLowerCase().includes(q))
          );
        }
        return true;
      })
      .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
  }, [menuItems, selectedCategory, selectedDiet, searchQuery]);

  const sortedCategories = useMemo(() => {
    return [...categories].sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
  }, [categories]);

  const groupedSections = useMemo(() => {
    if (selectedCategory !== "all" || searchQuery.trim()) {
      return null;
    }
    return sortedCategories
      .map((cat) => ({
        category: cat,
        items: filteredItems.filter((item) => item.categoryId === cat.id),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [sortedCategories, filteredItems, selectedCategory, searchQuery]);

  return (
    <div className="min-h-screen bg-background flex flex-col overflow-x-hidden">
      <Navbar onOpenCart={() => setCartOpen(true)} mode={mode} />

      {!isOrderingEnabled && (
        <div className="bg-amber-50 border-b border-amber-300 px-4 sm:px-6 py-3">
          <div className="container max-w-6xl mx-auto flex items-center justify-center text-center gap-2 text-amber-950 text-xs sm:text-sm font-bold">
            <span>
              We are wrapping up for the day and won&apos;t be taking online orders right now. Thank you for visiting Dropout Cafe!
            </span>
          </div>
        </div>
      )}

      {isTakeaway && (
        <div className="bg-emerald-500/10 border-b border-emerald-500/25 px-4 sm:px-6 py-3">
          <div className="container max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-start sm:items-center gap-2.5">
              <div className="h-8 w-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                <Package className="h-4 w-4" />
              </div>
              <div>
                <h1 className="text-xs sm:text-sm font-black text-foreground tracking-tight">
                  Takeaway &amp; Self-Pickup — Order from Anywhere
                </h1>
                <p className="text-[11px] text-muted-foreground">
                  Parcel charges (+₹10/item • +₹15/pizza) are already added. Pay online via UPI or at pickup.
                </p>
              </div>
            </div>
            <Link
              href="/"
              className="inline-flex items-center gap-1 text-[11px] font-bold text-primary hover:underline shrink-0 self-end sm:self-center"
            >
              <span>Dine-In? Select Table</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        </div>
      )}

      {/* Search + Category bar */}
      <div className="sticky top-14 z-30 bg-background/95 backdrop-blur-md border-b border-border/60">
        <div className="container max-w-6xl mx-auto px-4 sm:px-6 py-2.5 space-y-2">
          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              placeholder={isTakeaway ? "Search takeaway menu..." : "Search menu..."}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-xl border border-border/80 bg-card pl-9 pr-8 py-2 text-xs sm:text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Categories + Diet filters */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <button
              onClick={() => setSelectedCategory("all")}
              className={`shrink-0 px-3 py-1 rounded-full text-xs font-bold transition-all ${
                selectedCategory === "all"
                  ? "bg-[#211D1A] text-[#FAF8F5]"
                  : "bg-secondary text-muted-foreground hover:text-foreground"
              }`}
            >
              All
            </button>
            {sortedCategories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`shrink-0 px-3 py-1 rounded-full text-xs font-bold transition-all ${
                  selectedCategory === cat.id
                    ? "bg-[#211D1A] text-[#FAF8F5]"
                    : "bg-secondary text-muted-foreground hover:text-foreground"
                }`}
              >
                {cat.name}
              </button>
            ))}

            <span className="mx-1 text-border">|</span>
            <button
              onClick={() => setSelectedDiet("all")}
              className={`shrink-0 px-2.5 py-1 rounded-full text-xs font-bold transition-all ${
                selectedDiet === "all"
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              All
            </button>
            <button
              onClick={() => setSelectedDiet("veg")}
              className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold transition-all ${
                selectedDiet === "veg"
                  ? "bg-emerald-500/10 text-emerald-700 ring-1 ring-emerald-500/30"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 inline-block" />
              Veg
            </button>
            <button
              onClick={() => setSelectedDiet("egg")}
              className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold transition-all ${
                selectedDiet === "egg"
                  ? "bg-amber-500/10 text-amber-700 ring-1 ring-amber-500/30"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-600 inline-block" />
              Egg
            </button>

            {!isTakeaway && (
              <>
                <span className="mx-1 text-border">|</span>
                <Link
                  href="/takeaway"
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-700 border border-emerald-500/30 hover:bg-emerald-500/20 transition-all"
                >
                  <Package className="h-3 w-3" />
                  <span>Takeaway</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Menu Grid */}
      <main className="container max-w-6xl mx-auto px-4 sm:px-6 py-5 flex-1">
        {filteredItems.length === 0 ? (
          <div className="py-20 text-center space-y-3">
            <div className="h-12 w-12 rounded-full bg-secondary flex items-center justify-center mx-auto text-muted-foreground">
              <Coffee className="h-6 w-6" />
            </div>
            <p className="text-sm font-bold text-foreground">Nothing found</p>
            <button
              onClick={() => {
                setSearchQuery("");
                setSelectedCategory("all");
                setSelectedDiet("all");
              }}
              className="text-xs font-bold text-primary underline"
            >
              Reset filters
            </button>
          </div>
        ) : groupedSections ? (
          <div className="space-y-8">
            {groupedSections.map(({ category, items }) => (
              <section key={category.id} className="space-y-3.5">
                <div className="flex items-center justify-between border-b border-border/60 pb-2">
                  <h2 className="text-base sm:text-lg font-black text-foreground tracking-tight">
                    {category.name}
                  </h2>
                  <span className="text-[11px] font-bold text-muted-foreground bg-secondary px-2 py-0.5 rounded-full">
                    {items.length}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-5">
                  {items.map((item) => (
                    <MenuItemCard
                      key={item.id}
                      item={item}
                      isTakeaway={isTakeaway}
                      onOpenDetails={(i) => {
                        setActiveItem(i);
                        setItemModalOpen(true);
                      }}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-5">
            {filteredItems.map((item) => (
              <MenuItemCard
                key={item.id}
                item={item}
                isTakeaway={isTakeaway}
                onOpenDetails={(i) => {
                  setActiveItem(i);
                  setItemModalOpen(true);
                }}
              />
            ))}
          </div>
        )}

        <p className="mt-10 pt-4 border-t border-border/50 text-center text-[11px] text-muted-foreground">
          Images shown on the menu are for representation purposes only; actual dish presentation may vary.
        </p>
      </main>

      <Footer />

      {/* Mobile floating cart bar */}
      {cartCount > 0 && (
        <div className="fixed bottom-4 left-3 right-3 z-40 max-w-lg mx-auto sm:hidden animate-in slide-in-from-bottom-3 duration-200">
          <button
            onClick={() => setCartOpen(true)}
            className="w-full rounded-2xl bg-[#211D1A] text-[#FAF8F5] p-3 shadow-xl flex items-center justify-between active:scale-[0.98] transition-all border border-white/10"
          >
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-white font-black text-xs">
                {cartCount}
              </div>
              <div className="text-left">
                <span className="text-[10px] text-stone-400 block">
                  {isTakeaway ? "Takeaway • Parcel Included" : selectedTable || "No table"}
                </span>
                <span className="font-black text-sm">{formatCurrency(cartTotal)}</span>
              </div>
            </div>
            <div className="flex items-center gap-1 text-xs font-black text-primary">
              <span>View Cart</span>
              <ArrowRight className="h-4 w-4" />
            </div>
          </button>
        </div>
      )}

      <CartDrawer
        open={cartOpen}
        onOpenChange={setCartOpen}
        onCheckout={() => setCheckoutOpen(true)}
        onSelectTable={() => setTableModalOpen(true)}
        isTakeaway={isTakeaway}
      />
      <CheckoutModal
        open={checkoutOpen}
        onOpenChange={setCheckoutOpen}
        isTakeaway={isTakeaway}
      />
      <MenuItemModal
        item={activeItem}
        open={itemModalOpen}
        onOpenChange={setItemModalOpen}
        isTakeaway={isTakeaway}
      />
      {!isTakeaway && (
        <TableSelectorModal open={tableModalOpen} onOpenChange={setTableModalOpen} />
      )}
    </div>
  );
}
