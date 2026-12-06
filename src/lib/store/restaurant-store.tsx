"use client";

import React, { createContext, useContext, useEffect, useState, useMemo, useRef } from "react";
import { usePathname } from "next/navigation";
import {
  AddOnOption,
  AdminRole,
  CartItem,
  Category,
  DietType,
  MenuItem,
  MenuItemVariant,
  Order,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  StaffMember,
  TableState,
} from "@/types";
import { DROPOUT_TABLES, TableNumber, normalizeTableNumber, isTakeawayTable, paiseToRupees, normalizeOrderStatus, normalizePaymentStatus, getItemParcelChargeRupees, getTakeawayFlatParcelChargeRupees } from "@/lib/utils";
import { CAFE_DETAILS, MOCK_CATEGORIES, MOCK_MENU_ITEMS } from "@/lib/data/mock-menu";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { playNewOrderChime } from "@/lib/audio";
import { toast } from "sonner";

interface PlaceOrderParams {
  tableNumber: TableNumber;
  paymentMethod: PaymentMethod;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  idempotencyKey?: string;
}

interface RestaurantContextType {
  // Table state
  selectedTable: TableNumber | null;
  setSelectedTable: (table: TableNumber | null) => void;
  tables: TableState[];
  isTablesLoaded: boolean;
  updateTableCapacity: (tableNumber: TableNumber, capacity: number) => void;
  addTable: (tableNumber: string, capacity?: number) => Promise<boolean>;
  removeTable: (tableNumber: TableNumber) => Promise<boolean>;

  // Menu state
  menuItems: MenuItem[];
  categories: Category[];
  toggleItemAvailability: (itemId: string) => Promise<void>;
  addMenuItem: (item: Omit<MenuItem, "id">) => Promise<MenuItem>;
  updateMenuItem: (id: string, updates: Partial<MenuItem>) => Promise<void>;
  deleteMenuItem: (id: string) => Promise<void>;
  reorderMenuItems: (reorderedItems: MenuItem[]) => Promise<void>;
  moveMenuItemOrder: (id: string, direction: "up" | "down") => Promise<void>;

  // Category state
  addCategory: (category: Omit<Category, "id">) => Promise<Category>;
  updateCategory: (id: string, updates: Partial<Category>) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;
  reorderCategories: (reorderedCategories: Category[]) => Promise<void>;
  moveCategoryOrder: (id: string, direction: "up" | "down") => Promise<void>;

  // Cart state
  cart: CartItem[];
  addToCart: (
    item: MenuItem,
    quantity?: number,
    selectedAddOns?: AddOnOption[],
    specialInstructions?: string,
    selectedVariant?: MenuItemVariant,
    isParcel?: boolean
  ) => void;
  removeFromCart: (cartItemId: string) => void;
  updateQuantity: (cartItemId: string, quantity: number) => void;
  toggleCartItemParcel: (cartItemId: string) => void;
  setAllCartItemsParcel: (enabled: boolean) => void;
  clearCart: () => void;
  cartCount: number;
  cartSubtotal: number;
  cartTax: number;
  cartPackingCharges: number;
  cartTotal: number;

  // Orders state
  orders: Order[];
  placeOrder: (params: PlaceOrderParams) => Promise<Order>;
  updateOrderStatus: (orderId: string, status: OrderStatus) => void;
  updatePaymentStatus: (orderId: string, status: PaymentStatus, options?: { localOnly?: boolean; paymentMethod?: PaymentMethod }) => void;
  deleteOrder: (orderId: string) => Promise<void>;
  clearAllOrders: () => Promise<void>;
  getOrderById: (orderId: string) => Order | undefined;
  getOrdersByTable: (tableNumber: TableNumber) => Order[];

  // Staff state
  staff: StaffMember[];
  currentStaff: StaffMember | null;
  setCurrentStaff: (member: StaffMember | null) => void;
  addStaff: (member: Omit<StaffMember, "id">) => void;
  updateStaff: (id: string, updates: Partial<StaffMember>) => void;
  deleteStaff: (id: string) => void;
  toggleStaffDuty: (id: string) => void;

  // Cafe Operational Settings
  isOrderingEnabled: boolean;
  toggleOrderingEnabled: (enabled: boolean) => Promise<boolean>;

  // Admin Auth & Role
  isAdminAuthenticated: boolean;
  isAuthChecking: boolean;
  adminRole: AdminRole;
  adminLoginWithCredentials: (account: string, password: string) => Promise<{ success: boolean; role?: AdminRole; error?: string }>;
  adminLogout: () => Promise<void>;

  // Reset state
  resetToDefaults: () => void;
}

const RestaurantContext = createContext<RestaurantContextType | undefined>(undefined);

const LOCAL_STORAGE_KEYS = {
  CART: "dropout_pos_cart",
  ORDERS: "dropout_pos_orders",
  MENU_ITEMS: "dropout_pos_menu_items",
  CATEGORIES: "dropout_pos_categories",
  TABLE_CAPACITIES: "dropout_pos_table_capacities",
  TABLE_LIST: "dropout_pos_table_list",
  STAFF: "dropout_pos_staff",
  SELECTED_TABLE: "dropout_pos_selected_table",
};

const INITIAL_STAFF: StaffMember[] = [
  {
    id: "stf-1",
    name: "Kaushal Malvi",
    role: "Manager",
    phone: "+91 96446 79988",
    pin: "",
    status: "on_duty",
    joinedDate: "2024-01-15",
  },
];

const DEFAULT_CAPACITIES: Record<string, number> = {
  "Table 01": 2,
  "Table 02": 2,
  "Table 03": 4,
  "Table 04": 4,
  "Table 05": 4,
  "Table 06": 4,
  "Table 07": 6,
  "Table 08": 6,
  "Table 09": 4,
  "Table 10": 8,
};

// Production: orders start empty and synchronize live with Supabase
const INITIAL_EMPTY_ORDERS: Order[] = [];

export function RestaurantProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [selectedTable, setSelectedTableState] = useState<TableNumber | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [orders, setOrders] = useState<Order[]>(INITIAL_EMPTY_ORDERS);
  const [menuItems, setMenuItems] = useState<MenuItem[]>(MOCK_MENU_ITEMS);
  const [categories, setCategories] = useState<Category[]>(MOCK_CATEGORIES);
  const [tableList, setTableList] = useState<TableNumber[]>([...DROPOUT_TABLES]);
  const [isTablesLoaded, setIsTablesLoaded] = useState<boolean>(false);
  const [tableCapacities, setTableCapacities] = useState<Record<string, number>>(DEFAULT_CAPACITIES);
  const [staff, setStaff] = useState<StaffMember[]>(INITIAL_STAFF);
  const [currentStaff, setCurrentStaff] = useState<StaffMember | null>(null);
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState<boolean>(false);
  const [isOrderingEnabled, setIsOrderingEnabled] = useState<boolean>(true);
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(true);
  const [adminRole, setAdminRole] = useState<AdminRole>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const isAdminAuthenticatedRef = useRef<boolean>(false);
  const knownOrderIdsRef = useRef<Set<string>>(new Set());
  const isInitialOrderSyncRef = useRef<boolean>(true);
  const isSyncingOrdersRef = useRef<boolean>(false);
  const lastOrdersSignatureRef = useRef<string>("");
  const pendingOrderMutationsRef = useRef<
    Map<string, { status?: OrderStatus; paymentStatus?: PaymentStatus; paymentMethod?: PaymentMethod; expiresAt: number }>
  >(new Map());

  useEffect(() => {
    isAdminAuthenticatedRef.current = isAdminAuthenticated;
  }, [isAdminAuthenticated]);

  // Load state from localStorage on client mount
  useEffect(() => {
    try {
      const storedTableList = localStorage.getItem(LOCAL_STORAGE_KEYS.TABLE_LIST);
      if (storedTableList) {
        try {
          const parsed = JSON.parse(storedTableList);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setTableList(parsed);
          }
        } catch {
          // ignore
        }
      }

      const storedTable = localStorage.getItem(LOCAL_STORAGE_KEYS.SELECTED_TABLE);
      if (storedTable) {
        setSelectedTableState(storedTable as TableNumber);
      }

      const storedCart = localStorage.getItem(LOCAL_STORAGE_KEYS.CART);
      if (storedCart) setCart(JSON.parse(storedCart));

      const storedOrders = localStorage.getItem(LOCAL_STORAGE_KEYS.ORDERS);
      if (storedOrders) {
        try {
          const parsed = JSON.parse(storedOrders);
          if (Array.isArray(parsed)) {
            // Filter out old legacy dummy/mock tickets so fresh state can sync cleanly
            const legacyIds = new Set([
              "DRP-2758", "DRP-8063", "DRP-2908", "DRP-2421", "DRP-9579", "DRP-7329", "DRP-9855"
            ]);
            const filteredOrders = parsed.filter((o: Order) => !legacyIds.has(o.orderNumber));
            setOrders(filteredOrders);
            localStorage.setItem(LOCAL_STORAGE_KEYS.ORDERS, JSON.stringify(filteredOrders));
          }
        } catch {
          // ignore
        }
      }

      const storedMenuItems = localStorage.getItem(LOCAL_STORAGE_KEYS.MENU_ITEMS);
      if (storedMenuItems) {
        try {
          const parsed = JSON.parse(storedMenuItems);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const cleaned = parsed.filter(
              (p: MenuItem) =>
                p.id !== "item-test-1rs" &&
                !p.name.includes("₹1") &&
                p.name !== "Bati with Ghee" &&
                p.name !== "Bati without Ghee" &&
                p.id !== "item-081"
            );
            const missingMockItems = MOCK_MENU_ITEMS.filter(
              (m) => !cleaned.some((p: MenuItem) => p.id === m.id || p.name === m.name)
            );
            setMenuItems([...missingMockItems, ...cleaned]);
          }
        } catch (e) {
          console.warn("Could not parse menu items from local storage:", e);
        }
      }

      const storedCategories = localStorage.getItem(LOCAL_STORAGE_KEYS.CATEGORIES);
      if (storedCategories) setCategories(JSON.parse(storedCategories));

      const storedCapacities = localStorage.getItem(LOCAL_STORAGE_KEYS.TABLE_CAPACITIES);
      if (storedCapacities) setTableCapacities(JSON.parse(storedCapacities));

      const storedStaff = localStorage.getItem(LOCAL_STORAGE_KEYS.STAFF);
      if (storedStaff) {
        try {
          const parsed = JSON.parse(storedStaff);
          if (Array.isArray(parsed)) {
            const sanitized = parsed.map((s: StaffMember) =>
              s.name.includes("Rahul Verma")
                ? { ...s, name: "Kaushal Malvi", phone: "+91 96446 79988" }
                : s
            );
            setStaff(sanitized);
            localStorage.setItem(LOCAL_STORAGE_KEYS.STAFF, JSON.stringify(sanitized));
          }
        } catch {
          // ignore
        }
      }

      // Purge any legacy client-side auth flags so server HttpOnly cookie is single source of truth
      localStorage.removeItem("dropout_pos_admin_auth");
      localStorage.removeItem("dropout_pos_admin_role");
    } catch (e) {
      console.warn("Could not parse restaurant local storage:", e);
    } finally {
      setIsHydrated(true);
    }
  }, []);

  // Verify staff HttpOnly session cookie with server on mount and on staff route navigation
  useEffect(() => {
    let active = true;
    const isStaffRoute = pathname?.startsWith("/admin") || pathname?.startsWith("/kitchen");

    if (!isStaffRoute) {
      setIsAuthChecking(false);
      return;
    }

    setIsAuthChecking(true);
    fetch("/api/admin/session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { authenticated: false }))
      .then((data) => {
        if (!active) return;
        if (data?.authenticated && (data.role === "superadmin" || data.role === "kitchen")) {
          setIsAdminAuthenticated(true);
          setAdminRole(data.role);
          setCurrentStaff(
            data.role === "kitchen"
              ? {
                  id: "stf-kitchen",
                  name: "Kitchen Display Station",
                  role: "Head Chef",
                  phone: "",
                  pin: "",
                  status: "on_duty",
                  joinedDate: "2024-01-01",
                }
              : INITIAL_STAFF[0]
          );
        } else {
          setIsAdminAuthenticated(false);
          setAdminRole(null);
          setCurrentStaff(null);
        }
      })
      .catch(() => {
        if (!active) return;
        setIsAdminAuthenticated(false);
        setAdminRole(null);
      })
      .finally(() => {
        if (active) setIsAuthChecking(false);
      });

    return () => {
      active = false;
    };
  }, [pathname]);

  // Supabase Realtime synchronization & Initial data sync
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();

    let isMounted = true;

    const syncCategories = async () => {
      if (!supabase) return;
      try {
        const { data: dbCategories, error } = await supabase
          .from("menu_categories")
          .select("*")
          .order("display_order", { ascending: true })
          .order("created_at", { ascending: true });

        if (isMounted && !error && dbCategories && dbCategories.length > 0) {
          setCategories(
            dbCategories.map((c) => ({
              id: c.id,
              name: c.name,
              slug: c.slug,
              description: c.description || undefined,
              icon: c.icon || undefined,
              displayOrder: c.display_order ?? 0,
            }))
          );
        }
      } catch (err) {
        console.warn("Categories sync skipped:", err);
      }
    };

    const syncTables = async () => {
      try {
        const res = await fetch("/api/tables", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (isMounted && Array.isArray(data?.tables) && data.tables.length > 0) {
            const sortedRows = [...data.tables].sort((a: { table_number: string }, b: { table_number: string }) => {
              const numA = parseInt(String(a.table_number).replace(/\D/g, "") || "0", 10);
              const numB = parseInt(String(b.table_number).replace(/\D/g, "") || "0", 10);
              if (numA && numB && numA !== numB) return numA - numB;
              return String(a.table_number).localeCompare(String(b.table_number));
            });
            const list = sortedRows.map((t: { table_number: string }) => t.table_number as TableNumber);
            setTableList(list);
            const caps: Record<string, number> = {};
            sortedRows.forEach((t: { table_number: string; capacity?: number }) => {
              caps[t.table_number] = t.capacity || 4;
            });
            setTableCapacities((prev) => ({ ...prev, ...caps }));
            setSelectedTableState((prev) => {
              if (prev && !list.includes(prev)) {
                try {
                  localStorage.removeItem(LOCAL_STORAGE_KEYS.SELECTED_TABLE);
                } catch {
                  // ignore
                }
                return null;
              }
              return prev;
            });
            setIsTablesLoaded(true);
            return;
          }
        }
      } catch (err) {
        console.warn("Tables API sync failed, falling back to browser client:", err);
      }

      try {
        if (supabase) {
          const { data: dbTables, error } = await supabase
            .from("restaurant_tables")
            .select("table_number, capacity, is_active")
            .eq("is_active", true);

          if (isMounted && !error && dbTables && dbTables.length > 0) {
            const sortedRows = [...dbTables].sort((a, b) => {
              const numA = parseInt(String(a.table_number).replace(/\D/g, "") || "0", 10);
              const numB = parseInt(String(b.table_number).replace(/\D/g, "") || "0", 10);
              if (numA && numB && numA !== numB) return numA - numB;
              return String(a.table_number).localeCompare(String(b.table_number));
            });
            const list = sortedRows.map((t) => t.table_number as TableNumber);
            setTableList(list);
            const caps: Record<string, number> = {};
            sortedRows.forEach((t) => {
              caps[t.table_number] = t.capacity || 4;
            });
            setTableCapacities((prev) => ({ ...prev, ...caps }));
          }
        }
      } catch (err) {
        console.warn("Tables sync skipped:", err);
      } finally {
        if (isMounted) setIsTablesLoaded(true);
      }
    };

    const syncMenuItems = async () => {
      try {
        const res = await fetch("/api/menu");
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.items) && data.items.length > 0 && isMounted) {
            const filtered = data.items.filter(
              (m: MenuItem) => m.id !== "item-test-1rs" && !m.name.includes("₹1")
            );
            setMenuItems(filtered);
            return;
          }
        }
      } catch (err) {
        console.warn("Failed fetching from /api/menu, falling back to direct client:", err);
      }

      if (!supabase) return;
      try {
        const { data: dbItems, error } = await supabase
          .from("menu_items")
          .select(`
            *,
            category:menu_categories (id, name, slug),
            menu_variants (*),
            menu_addons (*)
          `)
          .order("created_at", { ascending: true });

        if (error) {
          console.warn("Supabase menu_items query error:", error);
          return;
        }

        if (isMounted && dbItems && dbItems.length > 0) {
          const mapped: MenuItem[] = dbItems.map((item): MenuItem => {
            const variants = Array.isArray(item.menu_variants)
              ? item.menu_variants
                  .sort((a: { display_order?: number }, b: { display_order?: number }) => (a.display_order ?? 0) - (b.display_order ?? 0))
                  .map((v: { id: string; name: string; price_paise: number; is_default?: boolean; is_available?: boolean }) => ({
                    id: v.id,
                    name: v.name,
                    price: paiseToRupees(v.price_paise),
                    isDefault: v.is_default,
                    isAvailable: v.is_available,
                  }))
              : [];

            const addons = Array.isArray(item.menu_addons)
              ? item.menu_addons.map((a: { id: string; name: string; price_paise: number }) => ({
                  id: a.id,
                  name: a.name,
                  price: paiseToRupees(a.price_paise),
                }))
              : [];

            const addOnGroups =
              addons.length > 0
                ? [
                    {
                      id: `grp-${item.id}`,
                      title: "Customisations & Add-ons",
                      options: addons,
                    },
                  ]
                : undefined;

            const comboTags = (item.tags || [])
              .filter((t: string) => t.startsWith("combo:"))
              .map((t: string) => t.replace(/^combo:/, ""));

            const isCombo = Boolean(
              item.tags?.includes("is_combo") ||
              comboTags.length > 0 ||
              item.name?.toLowerCase().includes("combo") ||
              (item.description && item.description.includes("+"))
            );

            const comboIncludes = comboTags.length > 0
              ? comboTags
              : isCombo && item.description && item.description.includes("+")
                ? item.description.split(/[\+,]/).map((s: string) => s.trim()).filter(Boolean)
                : undefined;

            const categoryInfo = item.category as { id?: string; name?: string; slug?: string } | null;
            const categoryName = categoryInfo?.name || "Combos & Buddy Meals";

            return {
              id: item.id,
              name: item.name,
              description: item.description || "",
              price: paiseToRupees(item.price_paise),
              oldPrice: item.old_price_paise ? paiseToRupees(item.old_price_paise) : undefined,
              discountText: item.discount_text || undefined,
              categoryId: item.category_id || "",
              categoryName,
              dietType: (item.diet_type as DietType) || "veg",
              imageUrl: item.image_url,
              isAvailable: item.is_available,
              isBestseller: item.is_bestseller,
              isChefSpecial: item.is_chef_special,
              preparationTimeMinutes: item.preparation_time_minutes || 15,
              portionSize: item.portion_size || undefined,
              tags: item.tags || [],
              displayOrder: 0,
              isCombo,
              comboIncludes,
              variants: variants.length > 0 ? variants : undefined,
              addOnGroups,
            };
          });

          // Filter out test items from production menu
          const filtered = mapped.filter(
            (m) => m.id !== "item-test-1rs" && !m.name.includes("₹1")
          );

          setMenuItems(filtered);
        }
      } catch (err) {
        console.warn("Menu items sync skipped:", err);
      }
    };

    const syncOrders = async (isBackgroundPoll = false) => {
      if (isSyncingOrdersRef.current) return;
      try {
        const isStaffRoute =
          typeof window !== "undefined" &&
          (window.location.pathname.startsWith("/kitchen") ||
            window.location.pathname.startsWith("/admin"));

        if (!isStaffRoute || !isAdminAuthenticatedRef.current) {
          return;
        }

        isSyncingOrdersRef.current = true;
        const ordersRes = await fetch("/api/orders", { cache: "no-store" });
        if (ordersRes.status === 401) {
          if (isMounted) {
            setIsAdminAuthenticated(false);
            setAdminRole(null);
            setCurrentStaff(null);
          }
          return;
        }
        if (ordersRes.ok) {
          const ordersJson = await ordersRes.json();
          if (isMounted && Array.isArray(ordersJson?.orders)) {
            const nowMs = Date.now();
            const rawFetched: Order[] = ordersJson.orders;

            // Preserve in-flight optimistic status/payment updates so background polls never revert button clicks
            const mergedOrders: Order[] = rawFetched.map((ord) => {
              const pending =
                pendingOrderMutationsRef.current.get(ord.id) ||
                pendingOrderMutationsRef.current.get(ord.orderNumber);

              if (!pending) return ord;
              if (nowMs > pending.expiresAt) {
                pendingOrderMutationsRef.current.delete(ord.id);
                pendingOrderMutationsRef.current.delete(ord.orderNumber);
                return ord;
              }

              const serverMatchesStatus = !pending.status || ord.status === pending.status;
              const serverMatchesPayment = !pending.paymentStatus || ord.paymentStatus === pending.paymentStatus;
              const serverMatchesMethod = !pending.paymentMethod || ord.paymentMethod === pending.paymentMethod;

              if (serverMatchesStatus && serverMatchesPayment && serverMatchesMethod) {
                pendingOrderMutationsRef.current.delete(ord.id);
                pendingOrderMutationsRef.current.delete(ord.orderNumber);
                return ord;
              }

              return {
                ...ord,
                status: pending.status || ord.status,
                paymentStatus: pending.paymentStatus || ord.paymentStatus,
                paymentMethod: pending.paymentMethod || ord.paymentMethod,
              };
            });

            // Detect new orders that arrived after initial load
            if (!isInitialOrderSyncRef.current) {
              const newlyArrived = mergedOrders.filter(
                (o) =>
                  !knownOrderIdsRef.current.has(o.id) &&
                  (normalizeOrderStatus(o.status) === "NEW" || normalizeOrderStatus(o.status) === "ACCEPTED")
              );

              if (newlyArrived.length > 0 && isStaffRoute) {
                playNewOrderChime();

                const firstOrder = newlyArrived[0];
                const itemsSummary = firstOrder.items
                  .map((i) => `${i.quantity}x ${i.name}`)
                  .slice(0, 2)
                  .join(", ");

                toast.info(`New Order: ${firstOrder.tableNumber} (${firstOrder.orderNumber})`, {
                  description: `${itemsSummary}${firstOrder.items.length > 2 ? " + more" : ""}`,
                  duration: 5000,
                });
              }
            }

            knownOrderIdsRef.current = new Set(mergedOrders.map((o) => o.id));
            const nextSignature = mergedOrders
              .map((o) => `${o.id}:${o.status}:${o.paymentStatus}:${o.items.length}`)
              .join("|");

            if (isInitialOrderSyncRef.current || nextSignature !== lastOrdersSignatureRef.current) {
              isInitialOrderSyncRef.current = false;
              lastOrdersSignatureRef.current = nextSignature;
              setOrders(mergedOrders);
            }
          }
        }
      } catch (err) {
        if (!isBackgroundPoll) {
          console.warn("Orders sync skipped:", err);
        }
      } finally {
        isSyncingOrdersRef.current = false;
      }
    };

    const syncSettings = async () => {
      try {
        const res = await fetch("/api/settings", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (isMounted && typeof data?.isOrderingEnabled === "boolean") {
            setIsOrderingEnabled(data.isOrderingEnabled);
          }
        }
      } catch {
        // ignore
      }
    };

    // Initial sync
    syncCategories();
    syncTables();
    syncMenuItems();
    syncOrders();
    syncSettings();

    // Background polling every 4 seconds (Realtime & focus handle instant updates)
    const pollingTimer = setInterval(() => {
      syncOrders(true);
    }, 4000);

    const settingsTimer = setInterval(() => {
      syncSettings();
    }, 12000);

    // 2. Immediate sync on window focus and tab visibility change
    const handleVisibilitySync = () => {
      if (document.visibilityState === "visible") {
        syncOrders(true);
        syncSettings();
      }
    };

    window.addEventListener("focus", handleVisibilitySync);
    document.addEventListener("visibilitychange", handleVisibilitySync);

    // Set up Supabase Realtime channel across all menu & order tables
    const realtimeChannel = supabase
      ? supabase
          .channel("dropout-pos-menu-realtime")
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "orders" },
            async () => {
              syncOrders();
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "restaurant_tables" },
            async () => {
              syncTables();
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "cafe_settings" },
            async () => {
              syncSettings();
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "menu_categories" },
            async () => {
              syncCategories();
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "menu_items" },
            async () => {
              syncMenuItems();
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "menu_variants" },
            async () => {
              syncMenuItems();
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "menu_addons" },
            async () => {
              syncMenuItems();
            }
          )
          .subscribe()
      : null;

    return () => {
      isMounted = false;
      clearInterval(pollingTimer);
      clearInterval(settingsTimer);
      window.removeEventListener("focus", handleVisibilitySync);
      document.removeEventListener("visibilitychange", handleVisibilitySync);
      if (supabase && realtimeChannel) {
        supabase.removeChannel(realtimeChannel);
      }
    };
  }, []);

  // Immediately fetch authoritative orders whenever staff authentication succeeds
  useEffect(() => {
    if (!isAdminAuthenticated) return;
    const isStaffRoute = pathname?.startsWith("/admin") || pathname?.startsWith("/kitchen");
    if (!isStaffRoute) return;

    fetch("/api/orders", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((ordersJson) => {
        if (Array.isArray(ordersJson?.orders)) {
          knownOrderIdsRef.current = new Set(ordersJson.orders.map((o: Order) => o.id));
          isInitialOrderSyncRef.current = false;
          setOrders(ordersJson.orders);
        }
      })
      .catch(() => null);
  }, [isAdminAuthenticated, pathname]);

  // Sync state to localStorage when changes occur
  useEffect(() => {
    if (!isHydrated) return;
    try {
      localStorage.setItem(LOCAL_STORAGE_KEYS.CART, JSON.stringify(cart));
    } catch (e) {
      console.warn("Failed saving cart", e);
    }
  }, [cart, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    try {
      localStorage.setItem(LOCAL_STORAGE_KEYS.ORDERS, JSON.stringify(orders));
    } catch (e) {
      console.warn("Failed saving orders", e);
    }
  }, [orders, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    try {
      localStorage.setItem(LOCAL_STORAGE_KEYS.MENU_ITEMS, JSON.stringify(menuItems));
    } catch (e) {
      console.warn("Failed saving menu items", e);
    }
  }, [menuItems, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    try {
      localStorage.setItem(LOCAL_STORAGE_KEYS.CATEGORIES, JSON.stringify(categories));
    } catch (e) {
      console.warn("Failed saving categories", e);
    }
  }, [categories, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    try {
      localStorage.setItem(LOCAL_STORAGE_KEYS.TABLE_CAPACITIES, JSON.stringify(tableCapacities));
    } catch (e) {
      console.warn("Failed saving table capacities", e);
    }
  }, [tableCapacities, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    try {
      localStorage.setItem(LOCAL_STORAGE_KEYS.TABLE_LIST, JSON.stringify(tableList));
    } catch (e) {
      console.warn("Failed saving table list", e);
    }
  }, [tableList, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    try {
      localStorage.setItem(LOCAL_STORAGE_KEYS.STAFF, JSON.stringify(staff));
    } catch (e) {
      console.warn("Failed saving staff", e);
    }
  }, [staff, isHydrated]);

  const setSelectedTable = (table: TableNumber | null) => {
    setSelectedTableState(table);
    if (table) {
      localStorage.setItem(LOCAL_STORAGE_KEYS.SELECTED_TABLE, table);
    } else {
      localStorage.removeItem(LOCAL_STORAGE_KEYS.SELECTED_TABLE);
    }
  };

  // Cart operations
  const addToCart = (
    item: MenuItem,
    qtyToAdd = 1,
    selectedAddOns: AddOnOption[] = [],
    specialInstructions?: string,
    selectedVariant?: MenuItemVariant,
    isParcel?: boolean
  ) => {
    const basePrice = selectedVariant ? selectedVariant.price : item.price;
    const addOnsTotal = selectedAddOns.reduce((sum, a) => sum + a.price, 0);
    const unitPrice = basePrice + addOnsTotal;
    const effectiveParcel = Boolean(isParcel);

    const variantKey = selectedVariant ? selectedVariant.id : "none";
    const addOnsKey = selectedAddOns
      .map((a) => a.id)
      .sort()
      .join(",");
    const instructionsKey = (specialInstructions || "").trim().toLowerCase();

    setCart((prevCart) => {
      const existingIndex = prevCart.findIndex((c) => {
        const cVariantKey = c.selectedVariant ? c.selectedVariant.id : "none";
        const cAddOnsKey = (c.selectedAddOns || [])
          .map((a) => a.id)
          .sort()
          .join(",");
        const cInstructionsKey = (c.specialInstructions || "").trim().toLowerCase();
        return (
          c.menuItem.id === item.id &&
          cVariantKey === variantKey &&
          cAddOnsKey === addOnsKey &&
          cInstructionsKey === instructionsKey &&
          Boolean(c.isParcel) === effectiveParcel
        );
      });

      if (existingIndex > -1) {
        const updated = [...prevCart];
        updated[existingIndex] = {
          ...updated[existingIndex],
          quantity: updated[existingIndex].quantity + qtyToAdd,
        };
        return updated;
      }

      return [
        ...prevCart,
        {
          id: `${item.id}-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          menuItem: item,
          quantity: qtyToAdd,
          selectedVariant,
          selectedAddOns: selectedAddOns.length > 0 ? selectedAddOns : undefined,
          specialInstructions: specialInstructions?.trim() || undefined,
          unitPrice,
          isParcel: effectiveParcel || undefined,
        },
      ];
    });
  };

  const removeFromCart = (cartItemId: string) => {
    setCart((prev) => prev.filter((item) => item.id !== cartItemId));
  };

  const updateQuantity = (cartItemId: string, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(cartItemId);
      return;
    }
    setCart((prev) =>
      prev.map((item) =>
        item.id === cartItemId ? { ...item, quantity } : item
      )
    );
  };

  const clearCart = () => {
    setCart([]);
  };

  const toggleCartItemParcel = (cartItemId: string) => {
    setCart((prev) =>
      prev.map((item) =>
        item.id === cartItemId ? { ...item, isParcel: !item.isParcel } : item
      )
    );
  };

  const setAllCartItemsParcel = (enabled: boolean) => {
    setCart((prev) => {
      const needsChange = prev.some((item) => Boolean(item.isParcel) !== enabled);
      if (!needsChange) return prev;
      return prev.map((item) => ({ ...item, isParcel: enabled || undefined }));
    });
  };

  // Cart calculations
  const cartCount = useMemo(() => {
    return cart.reduce((sum, item) => sum + item.quantity, 0);
  }, [cart]);

  const cartSubtotal = useMemo(() => {
    return cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  }, [cart]);

  const cartTax = useMemo(() => {
    return Math.round(cartSubtotal * CAFE_DETAILS.gstRate * 100) / 100;
  }, [cartSubtotal]);

  const isTakeawayPath = pathname?.startsWith("/takeaway") || false;

  const cartPackingCharges = useMemo(() => {
    if (isTakeawayPath) {
      return getTakeawayFlatParcelChargeRupees(cart.map((item) => item.menuItem));
    }
    return cart.reduce((sum, item) => {
      if (!item.isParcel) return sum;
      const perUnit = getItemParcelChargeRupees(
        item.menuItem.name,
        item.menuItem.categoryName,
        item.menuItem.categoryId
      );
      return sum + perUnit * item.quantity;
    }, 0);
  }, [cart, isTakeawayPath]);

  const cartTotal = useMemo(() => {
    return Math.round(cartSubtotal + cartTax + cartPackingCharges);
  }, [cartSubtotal, cartTax, cartPackingCharges]);

  // Order operations
  const placeOrder = async (params: PlaceOrderParams): Promise<Order> => {
    // 1. Post to validated server-side order API (which recalculates all amounts strictly in integer paise)
    try {
      const isTakeawayOrder = isTakeawayTable(params.tableNumber);
      const payload = {
        tableNumber: params.tableNumber,
        paymentMethod: params.paymentMethod,
        customerName: params.customerName,
        customerPhone: params.customerPhone,
        notes: params.notes,
        idempotencyKey: params.idempotencyKey,
        items: cart.map((c) => ({
          menuItemId: c.menuItem.id,
          name: c.selectedVariant ? `${c.menuItem.name} (${c.selectedVariant.name})` : c.menuItem.name,
          price: c.unitPrice,
          quantity: c.quantity,
          dietType: c.menuItem.dietType,
          selectedVariant: c.selectedVariant,
          selectedAddOns: c.selectedAddOns?.map((a) => ({ id: a.id, name: a.name, price: a.price })),
          specialInstructions: c.specialInstructions,
          isCombo: c.menuItem.isCombo,
          comboIncludes: c.menuItem.comboIncludes,
          isParcel: isTakeawayOrder ? false : Boolean(c.isParcel),
        })),
      };

      const res = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(params.idempotencyKey ? { "x-idempotency-key": params.idempotencyKey } : {}),
        },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const data = await res.json();
        if (data?.order) {
          setOrders((prev) => [data.order, ...prev.filter((o) => o.id !== data.order.id)]);
          clearCart();
          return data.order;
        }
      } else {
        const errJson = await res.json().catch(() => null);
        if (errJson?.error) {
          throw new Error(errJson.error);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message && !err.message.includes("fetch")) {
        throw err;
      }
      console.warn("Server order placement error, falling back to local creation:", err);
    }

    // Graceful offline/local fallback (DRP-date-order, e.g. DRP-YYYYMMDD-001)
    const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    const yyyy = istNow.getUTCFullYear();
    const mm = String(istNow.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(istNow.getUTCDate()).padStart(2, "0");
    const dateStr = `${yyyy}${mm}${dd}`;
    const prefix = `DRP-${dateStr}-`;

    let maxSeq = 0;
    for (const ord of orders) {
      const match = ord.orderNumber?.match(new RegExp(`^${prefix}(\\d+)`));
      if (match && match[1]) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxSeq) {
          maxSeq = num;
        }
      }
    }
    const nextSeq = maxSeq + 1;
    const orderNumber = `${prefix}${String(nextSeq).padStart(3, "0")}`;

    const isTakeawayFallback = isTakeawayTable(params.tableNumber);
    const orderItems = cart.map((c) => ({
      id: `oi-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      menuItemId: c.menuItem.id,
      name: c.selectedVariant ? `${c.menuItem.name} (${c.selectedVariant.name})` : c.menuItem.name,
      price: c.unitPrice,
      quantity: c.quantity,
      dietType: c.menuItem.dietType,
      selectedVariant: c.selectedVariant,
      selectedAddOns: c.selectedAddOns?.map((a) => ({ name: a.name, price: a.price })),
      specialInstructions: c.specialInstructions,
      isCombo: c.menuItem.isCombo,
      comboIncludes: c.menuItem.comboIncludes,
      isParcel: isTakeawayFallback ? false : Boolean(c.isParcel),
      parcelCharge: !isTakeawayFallback && c.isParcel
        ? getItemParcelChargeRupees(c.menuItem.name, c.menuItem.categoryName, c.menuItem.categoryId) * c.quantity
        : 0,
    }));

    const newOrder: Order = {
      id: `ord-${Date.now()}`,
      orderNumber,
      tableNumber: params.tableNumber,
      items: orderItems,
      subtotal: cartSubtotal,
      tax: cartTax,
      packingCharges: cartPackingCharges,
      total: cartTotal,
      status: "NEW",
      paymentMethod: params.paymentMethod,
      paymentStatus: "PENDING",
      customerName: params.customerName?.trim() || undefined,
      customerPhone: params.customerPhone?.trim() || undefined,
      notes: params.notes?.trim() || undefined,
      idempotencyKey: params.idempotencyKey,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    setOrders((prev) => [newOrder, ...prev]);
    clearCart();
    return newOrder;
  };

  const updateOrderStatus = async (orderId: string, status: OrderStatus) => {
    const canonicalStatus = normalizeOrderStatus(status);
    const targetOrder = orders.find((o) => o.id === orderId || o.orderNumber === orderId);
    const currentPaySt = targetOrder ? normalizePaymentStatus(targetOrder.paymentStatus) : null;
    const optimisticCancelPayment =
      canonicalStatus === "CANCELLED" &&
      currentPaySt !== "PAID" &&
      currentPaySt !== "REFUNDED"
        ? ("CANCELLED" as PaymentStatus)
        : undefined;

    const prevPending = pendingOrderMutationsRef.current.get(orderId);
    pendingOrderMutationsRef.current.set(orderId, {
      ...prevPending,
      status: canonicalStatus,
      ...(optimisticCancelPayment ? { paymentStatus: optimisticCancelPayment } : {}),
      expiresAt: Date.now() + 8000,
    });

    // Optimistic local update (instant 0ms UI response)
    setOrders((prev) => {
      const next = prev.map((ord) =>
        ord.id === orderId || ord.orderNumber === orderId
          ? {
              ...ord,
              status: canonicalStatus,
              ...(optimisticCancelPayment ? { paymentStatus: optimisticCancelPayment } : {}),
              updatedAt: new Date().toISOString(),
            }
          : ord
      );
      lastOrdersSignatureRef.current = next
        .map((o) => `${o.id}:${o.status}:${o.paymentStatus}:${o.items.length}`)
        .join("|");
      return next;
    });

    try {
      const res = await fetch("/api/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, status: canonicalStatus }),
      });
      if (!res.ok) {
        pendingOrderMutationsRef.current.delete(orderId);
        toast.error("Could not update order status. Please try again.");
      }
    } catch (err) {
      pendingOrderMutationsRef.current.delete(orderId);
      console.warn("API order status update warning:", err);
    }
  };

  const updatePaymentStatus = async (
    orderId: string,
    paymentStatus: PaymentStatus,
    options?: { localOnly?: boolean; paymentMethod?: PaymentMethod }
  ) => {
    const canonicalPaymentStatus = normalizePaymentStatus(paymentStatus);
    const prevPending = pendingOrderMutationsRef.current.get(orderId);
    pendingOrderMutationsRef.current.set(orderId, {
      ...prevPending,
      paymentStatus: canonicalPaymentStatus,
      ...(options?.paymentMethod ? { paymentMethod: options.paymentMethod } : {}),
      expiresAt: Date.now() + 8000,
    });

    setOrders((prev) => {
      const next = prev.map((ord) =>
        ord.id === orderId || ord.orderNumber === orderId
          ? {
              ...ord,
              paymentStatus: canonicalPaymentStatus,
              ...(options?.paymentMethod ? { paymentMethod: options.paymentMethod } : {}),
              updatedAt: new Date().toISOString(),
            }
          : ord
      );
      lastOrdersSignatureRef.current = next
        .map((o) => `${o.id}:${o.status}:${o.paymentStatus}:${o.paymentMethod}:${o.items.length}`)
        .join("|");
      return next;
    });

    if (options?.localOnly) {
      return;
    }

    try {
      const res = await fetch("/api/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          paymentStatus: canonicalPaymentStatus,
          ...(options?.paymentMethod ? { paymentMethod: options.paymentMethod } : {}),
        }),
      });
      if (!res.ok) {
        pendingOrderMutationsRef.current.delete(orderId);
        toast.error("Could not update payment status.");
      }
    } catch (err) {
      pendingOrderMutationsRef.current.delete(orderId);
      console.warn("API payment status update warning:", err);
    }
  };

  const deleteOrder = async (orderId: string): Promise<void> => {
    setOrders((prev) => prev.filter((o) => o.id !== orderId && o.orderNumber !== orderId));
    try {
      await fetch(`/api/orders?orderId=${encodeURIComponent(orderId)}`, { method: "DELETE" });
    } catch (e) {
      console.warn("Failed deleting order:", e);
    }
  };

  const clearAllOrders = async (): Promise<void> => {
    knownOrderIdsRef.current = new Set();
    isInitialOrderSyncRef.current = false;
    setOrders([]);
    try {
      localStorage.removeItem(LOCAL_STORAGE_KEYS.ORDERS);
      await fetch("/api/orders?all=true", { method: "DELETE" });
    } catch (e) {
      console.warn("Failed clearing all orders:", e);
    }
  };

  // Menu item CRUD
  const toggleItemAvailability = async (itemId: string) => {
    const item = menuItems.find((i) => i.id === itemId);
    const updatedVal = item ? !item.isAvailable : false;

    setMenuItems((prev) =>
      prev.map((i) =>
        i.id === itemId ? { ...i, isAvailable: updatedVal } : i
      )
    );

    try {
      await fetch("/api/menu", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: itemId, isAvailable: updatedVal }),
      });
    } catch (e) {
      console.warn("Failed syncing item availability via /api/menu:", e);
    }
  };

  const addMenuItem = async (item: Omit<MenuItem, "id">): Promise<MenuItem> => {
    const localId = `item-${Date.now()}`;
    const newItem: MenuItem = {
      ...item,
      id: localId,
      displayOrder: item.displayOrder ?? menuItems.length + 1,
    };
    setMenuItems((prev) => [newItem, ...prev]);

    try {
      const res = await fetch("/api/menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.item) {
          const createdItem: MenuItem = {
            ...newItem,
            ...data.item,
          };
          setMenuItems((prev) =>
            prev.map((m) => (m.id === localId ? createdItem : m))
          );
          return createdItem;
        }
      }
    } catch (e) {
      console.warn("Failed adding menu item via /api/menu:", e);
    }
    return newItem;
  };

  const updateMenuItem = async (id: string, updates: Partial<MenuItem>): Promise<void> => {
    setMenuItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...updates } : item))
    );

    try {
      await fetch("/api/menu", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...updates }),
      });
    } catch (e) {
      console.warn("Failed updating menu item via /api/menu:", e);
    }
  };

  const deleteMenuItem = async (id: string): Promise<void> => {
    setMenuItems((prev) => prev.filter((item) => item.id !== id));

    try {
      await fetch(`/api/menu?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
    } catch (e) {
      console.warn("Failed deleting menu item via /api/menu:", e);
    }
  };

  const reorderMenuItems = async (reorderedItems: MenuItem[]): Promise<void> => {
    const updated = reorderedItems.map((item, idx) => ({
      ...item,
      displayOrder: idx + 1,
    }));
    setMenuItems(updated);

    // Display order maintained locally; Supabase menu_items table sorts by created_at
  };

  const moveMenuItemOrder = async (id: string, direction: "up" | "down"): Promise<void> => {
    const currentItem = menuItems.find((m) => m.id === id);
    if (!currentItem) return;

    // Filter items in the same category
    const catItems = menuItems.filter((m) => m.categoryId === currentItem.categoryId);
    const catIndex = catItems.findIndex((m) => m.id === id);
    if (catIndex === -1) return;
    if (direction === "up" && catIndex === 0) return;
    if (direction === "down" && catIndex === catItems.length - 1) return;

    const targetIndex = direction === "up" ? catIndex - 1 : catIndex + 1;
    const reorderedCatItems = [...catItems];
    const [moved] = reorderedCatItems.splice(catIndex, 1);
    reorderedCatItems.splice(targetIndex, 0, moved);

    // Merge back
    const otherItems = menuItems.filter((m) => m.categoryId !== currentItem.categoryId);
    const newFullItems = [...reorderedCatItems, ...otherItems];

    await reorderMenuItems(newFullItems);
  };

  // Category CRUD (persisted via authenticated /api/categories endpoint)
  const addCategory = async (category: Omit<Category, "id">): Promise<Category> => {
    const localId = `cat-${Date.now()}`;
    const newCategory: Category = {
      ...category,
      id: localId,
      displayOrder: category.displayOrder ?? categories.length + 1,
    };
    setCategories((prev) => [...prev, newCategory]);

    try {
      const res = await fetch("/api/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(category),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.category) {
          setCategories((prev) =>
            prev.map((c) => (c.id === localId ? data.category : c))
          );
          return data.category;
        }
      }
    } catch (e) {
      console.warn("Failed adding category via /api/categories:", e);
    }
    return newCategory;
  };

  const updateCategory = async (id: string, updates: Partial<Category>): Promise<void> => {
    setCategories((prev) =>
      prev.map((cat) => (cat.id === id ? { ...cat, ...updates } : cat))
    );

    try {
      await fetch("/api/categories", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...updates }),
      });
    } catch (e) {
      console.warn("Failed updating category via /api/categories:", e);
    }
  };

  const deleteCategory = async (id: string): Promise<void> => {
    setCategories((prev) => prev.filter((cat) => cat.id !== id));

    try {
      await fetch(`/api/categories?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
    } catch (e) {
      console.warn("Failed deleting category via /api/categories:", e);
    }
  };

  const reorderCategories = async (reorderedCategories: Category[]): Promise<void> => {
    const updated = reorderedCategories.map((cat, idx) => ({
      ...cat,
      displayOrder: idx + 1,
    }));
    setCategories(updated);

    try {
      await fetch("/api/categories", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reorder: updated.map((cat) => ({ id: cat.id, displayOrder: cat.displayOrder })),
        }),
      });
    } catch (e) {
      console.warn("Failed updating categories order via /api/categories:", e);
    }
  };

  const moveCategoryOrder = async (id: string, direction: "up" | "down"): Promise<void> => {
    const index = categories.findIndex((c) => c.id === id);
    if (index === -1) return;
    if (direction === "up" && index === 0) return;
    if (direction === "down" && index === categories.length - 1) return;

    const targetIndex = direction === "up" ? index - 1 : index + 1;
    const reordered = [...categories];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    await reorderCategories(reordered);
  };

  // Table management (persisted via authenticated /api/tables endpoint)
  const updateTableCapacity = (tableNumber: TableNumber, capacity: number) => {
    setTableCapacities((prev) => ({
      ...prev,
      [tableNumber]: capacity,
    }));
    fetch("/api/tables", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tableNumber, capacity }),
    }).catch((e) => console.warn("Failed updating table capacity:", e));
  };

  const addTable = async (tableNum: string, capacity = 4): Promise<boolean> => {
    const rawTrimmed = tableNum.trim();
    const normalized = normalizeTableNumber(rawTrimmed);
    let cleanName = normalized || rawTrimmed;
    if (!normalized) {
      cleanName = cleanName.toLowerCase().startsWith("table")
        ? `Table ${cleanName.replace(/^table\s*/i, "").trim()}`
        : `Table ${cleanName}`;
    }

    if (tableList.some((t) => t.toLowerCase() === cleanName.toLowerCase())) {
      toast.error(`${cleanName} already exists!`);
      return false;
    }

    const updated = [...tableList, cleanName as TableNumber].sort((a, b) => {
      const numA = parseInt(a.replace(/\D/g, "") || "0", 10);
      const numB = parseInt(b.replace(/\D/g, "") || "0", 10);
      if (numA && numB && numA !== numB) return numA - numB;
      return a.localeCompare(b);
    });

    const previousList = tableList;
    setTableList(updated);
    setTableCapacities((prev) => ({
      ...prev,
      [cleanName]: capacity,
    }));

    try {
      const res = await fetch("/api/tables", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tableNumber: cleanName, capacity }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setTableList(previousList);
        toast.error(errData?.error || "Failed to save table to database");
        return false;
      }
    } catch (e) {
      console.warn("Could not insert table via /api/tables:", e);
      setTableList(previousList);
      toast.error("Network error while adding table");
      return false;
    }

    toast.success(`${cleanName} added to dining floor!`);
    return true;
  };

  const removeTable = async (tableNum: TableNumber): Promise<boolean> => {
    const hasActiveOrder = orders.some(
      (o) =>
        o.tableNumber === tableNum &&
        normalizeOrderStatus(o.status) !== "COMPLETED" &&
        normalizeOrderStatus(o.status) !== "CANCELLED"
    );

    if (hasActiveOrder) {
      toast.error(`Cannot remove ${tableNum} because it has an active order in progress.`);
      return false;
    }

    if (tableList.length <= 1) {
      toast.error("At least one dining table must remain active.");
      return false;
    }

    const previousList = tableList;
    const updated = tableList.filter((t) => t !== tableNum);
    setTableList(updated);

    if (selectedTable === tableNum) {
      setSelectedTable(updated[0] || null);
    }

    try {
      const res = await fetch(`/api/tables?tableNumber=${encodeURIComponent(tableNum)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setTableList(previousList);
        toast.error(errData?.error || "Failed to remove table from database");
        return false;
      }
    } catch (e) {
      console.warn("Could not deactivate table via /api/tables:", e);
      setTableList(previousList);
      toast.error("Network error while removing table");
      return false;
    }

    toast.success(`${tableNum} removed from dining floor.`);
    return true;
  };

  // Staff CRUD
  const addStaff = (member: Omit<StaffMember, "id">) => {
    const newMember: StaffMember = {
      ...member,
      id: `stf-${Date.now()}`,
    };
    setStaff((prev) => [...prev, newMember]);
  };

  const updateStaff = (id: string, updates: Partial<StaffMember>) => {
    setStaff((prev) =>
      prev.map((s) => (s.id === id ? { ...s, ...updates } : s))
    );
  };

  const deleteStaff = (id: string) => {
    setStaff((prev) => prev.filter((s) => s.id !== id));
  };

  const toggleStaffDuty = (id: string) => {
    setStaff((prev) =>
      prev.map((s) =>
        s.id === id
          ? { ...s, status: s.status === "on_duty" ? "off_duty" : "on_duty" }
          : s
      )
    );
  };

  const toggleOrderingEnabled = async (enabled: boolean): Promise<boolean> => {
    const prevVal = isOrderingEnabled;
    setIsOrderingEnabled(enabled);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isOrderingEnabled: enabled }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        setIsOrderingEnabled(prevVal);
        toast.error(err?.error || "Failed to update ordering status");
        return false;
      }
      toast.success(
        enabled
          ? "Online ordering is now OPEN! Customers can place orders."
          : "Online ordering PAUSED — customers will see wrapping up message."
      );
      return true;
    } catch {
      setIsOrderingEnabled(prevVal);
      toast.error("Network error updating ordering status");
      return false;
    }
  };

  // Admin Auth with Supabase Auth (HttpOnly cookie issued by /api/admin/login)
  const adminLoginWithCredentials = async (account: string, password: string) => {
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account, password }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const resolvedRole = (data?.role as AdminRole) || "superadmin";
        setIsAdminAuthenticated(true);
        setAdminRole(resolvedRole);

        if (resolvedRole === "kitchen") {
          setCurrentStaff({
            id: "stf-kitchen",
            name: "Kitchen Display Station",
            role: "Head Chef",
            phone: "",
            pin: "",
            status: "on_duty",
            joinedDate: "2024-01-01",
          });
        } else {
          setCurrentStaff(INITIAL_STAFF[0]);
        }

        return { success: true, role: resolvedRole };
      }
      return { success: false, error: data?.error || "Invalid username or password." };
    } catch (err) {
      console.error("adminLoginWithCredentials error:", err);
      return { success: false, error: "Network error during authentication." };
    }
  };

  const adminLogout = async () => {
    setIsAdminAuthenticated(false);
    setAdminRole(null);
    setCurrentStaff(null);
    setOrders([]);
    try {
      localStorage.removeItem("dropout_pos_admin_auth");
      localStorage.removeItem("dropout_pos_admin_role");
      await fetch("/api/admin/logout", { method: "POST" }).catch(() => null);
      const supabase = getSupabaseBrowserClient();
      if (supabase) {
        await supabase.auth.signOut().catch(() => null);
      }
    } catch {
      // ignore
    }
  };

  const getOrderById = (orderId: string) => {
    return orders.find((o) => o.id === orderId || o.orderNumber === orderId);
  };

  const getOrdersByTable = (tableNumber: TableNumber) => {
    return orders.filter((o) => o.tableNumber === tableNumber);
  };

  // Build reactive status for all configured tables
  const tables: TableState[] = useMemo(() => {
    return tableList.map((tableNum) => {
      const tableNumSlug = tableNum.toLowerCase().replace(/\s+/g, "-");
      const activeOrder = orders.find(
        (o) =>
          o.tableNumber === tableNum &&
          normalizeOrderStatus(o.status) !== "COMPLETED" &&
          normalizeOrderStatus(o.status) !== "CANCELLED"
      );

      let status: "available" | "occupied" | "needs_attention" = "available";
      if (activeOrder) {
        status = normalizeOrderStatus(activeOrder.status) === "READY" ? "needs_attention" : "occupied";
      }

      return {
        tableNumber: tableNum,
        qrCodeUrl: `/table/${tableNumSlug.replace("table-", "")}`,
        status,
        capacity: tableCapacities[tableNum] || 4,
        activeOrderId: activeOrder?.id,
        activeOrderTotal: activeOrder?.total,
        activeOrderItemsCount: activeOrder?.items.reduce((s, i) => s + i.quantity, 0),
        occupiedSince: activeOrder?.createdAt,
      };
    });
  }, [tableList, orders, tableCapacities]);

  const resetToDefaults = () => {
    localStorage.clear();
    setOrders(INITIAL_EMPTY_ORDERS);
    setMenuItems(MOCK_MENU_ITEMS);
    setCategories(MOCK_CATEGORIES);
    setTableCapacities(DEFAULT_CAPACITIES);
    setTableList([...DROPOUT_TABLES]);
    setStaff(INITIAL_STAFF);
    setCart([]);
    setSelectedTableState(null);
    setIsAdminAuthenticated(false);
    setAdminRole(null);
  };

  return (
    <RestaurantContext.Provider
      value={{
        selectedTable,
        setSelectedTable,
        tables,
        isTablesLoaded,
        updateTableCapacity,
        addTable,
        removeTable,
        menuItems,
        categories,
        toggleItemAvailability,
        addMenuItem,
        updateMenuItem,
        deleteMenuItem,
        reorderMenuItems,
        moveMenuItemOrder,
        addCategory,
        updateCategory,
        deleteCategory,
        reorderCategories,
        moveCategoryOrder,
        cart,
        addToCart,
        removeFromCart,
        updateQuantity,
        toggleCartItemParcel,
        setAllCartItemsParcel,
        clearCart,
        cartCount,
        cartSubtotal,
        cartTax,
        cartPackingCharges,
        cartTotal,
        orders,
        placeOrder,
        updateOrderStatus,
        updatePaymentStatus,
        deleteOrder,
        clearAllOrders,
        getOrderById,
        getOrdersByTable,
        staff,
        currentStaff,
        setCurrentStaff,
        addStaff,
        updateStaff,
        deleteStaff,
        toggleStaffDuty,
        isOrderingEnabled,
        toggleOrderingEnabled,
        isAdminAuthenticated,
        isAuthChecking,
        adminRole,
        adminLoginWithCredentials,
        adminLogout,
        resetToDefaults,
      }}
    >
      {children}
    </RestaurantContext.Provider>
  );
}

export function useRestaurant() {
  const context = useContext(RestaurantContext);
  if (!context) {
    throw new Error("useRestaurant must be used within a RestaurantProvider");
  }
  return context;
}
