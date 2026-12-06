import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getStaffSessionFromRequest, isDirectBrowserDocumentRequest, directBrowserBlockedResponse, verifyStaffCsrfOrigin } from "@/lib/auth/staff-session";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { sanitizeText, sanitizePhone, safeServerError, isValidUuid, escapeLikePattern } from "@/lib/security/sanitize";
import {
  normalizeTableNumber,
  TAKEAWAY_TABLE,
  isTakeawayTable,
  normalizeOrderStatus,
  normalizePaymentStatus,
  paiseToRupees,
  rupeesToPaise,
  getItemParcelChargePaise,
  getTakeawayFlatParcelChargePaise,
  TableNumber,
} from "@/lib/utils";
import { MOCK_MENU_ITEMS } from "@/lib/data/mock-menu";
import { DietType, MenuItemVariant, Order, OrderItem, PaymentMethod } from "@/types";

export const dynamic = "force-dynamic";

interface IncomingOrderItem {
  menuItemId: string;
  name?: string;
  price?: number;
  quantity: number;
  dietType?: DietType;
  selectedVariant?: MenuItemVariant;
  selectedAddOns?: { id?: string; name: string; price?: number }[];
  specialInstructions?: string;
  isCombo?: boolean;
  comboIncludes?: string[];
  isParcel?: boolean;
}

interface CreateOrderRequestBody {
  tableNumber: string;
  paymentMethod: PaymentMethod;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  idempotencyKey?: string;
  items: IncomingOrderItem[];
}

/**
 * Generates formatted, sequential order number: DRP-YYYYMMDD-001, 002, etc.
 * Uses Indian Standard Time (UTC+5:30) for daily calendar reset.
 */
async function generateNextOrderNumber(supabaseAdmin: ReturnType<typeof getSupabaseAdminClient>): Promise<string> {
  const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const yyyy = istNow.getUTCFullYear();
  const mm = String(istNow.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(istNow.getUTCDate()).padStart(2, "0");
  const dateStr = `${yyyy}${mm}${dd}`;
  const prefix = `DRP-${dateStr}-`;

  if (supabaseAdmin) {
    try {
      const { data: latestOrders } = await supabaseAdmin
        .from("orders")
        .select("order_number")
        .ilike("order_number", `${prefix}%`)
        .order("created_at", { ascending: false })
        .limit(25);

      let maxSeq = 0;
      if (latestOrders && latestOrders.length > 0) {
        for (const row of latestOrders) {
          const match = row.order_number?.match(new RegExp(`^${prefix}(\\d+)`));
          if (match && match[1]) {
            const num = parseInt(match[1], 10);
            if (!isNaN(num) && num > maxSeq) {
              maxSeq = num;
            }
          }
        }
      }

      const nextSeq = maxSeq + 1;
      return `${prefix}${String(nextSeq).padStart(3, "0")}`;
    } catch (err) {
      console.warn("Error calculating sequential order number from Supabase:", err);
    }
  }

  // Fallback random sequence if offline
  const fallbackSeq = Math.floor(1 + Math.random() * 999);
  return `${prefix}${String(fallbackSeq).padStart(3, "0")}`;
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`create-cafe-order:${ip}`, 20, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many orders placed from this device. Please wait a few minutes." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const headerIdempotency = req.headers.get("x-idempotency-key");
    const body = (await req.json()) as CreateOrderRequestBody;

    if (!body || !body.tableNumber || !Array.isArray(body.items) || body.items.length === 0) {
      return NextResponse.json(
        { error: "Invalid order payload. Must include tableNumber and at least one item." },
        { status: 400 }
      );
    }

    const idempotencyKey = (headerIdempotency || body.idempotencyKey || "").trim();

    // 1. Strict table validation against active tables (or Takeaway order)
    const rawTableStr = sanitizeText(body.tableNumber, 40);
    const isTakeaway = isTakeawayTable(rawTableStr);
    let normalizedTable = isTakeaway ? TAKEAWAY_TABLE : normalizeTableNumber(rawTableStr);

    const supabaseAdmin = getSupabaseAdminClient();
    if (supabaseAdmin) {
      const { data: settingsRow } = await supabaseAdmin
        .from("cafe_settings")
        .select("is_ordering_enabled")
        .limit(1)
        .maybeSingle();

      if (settingsRow && settingsRow.is_ordering_enabled === false) {
        return NextResponse.json(
          {
            error:
              "We are wrapping up for now and won't be taking online orders at the moment. Please check with our counter staff.",
          },
          { status: 403 }
        );
      }
    }
    if (supabaseAdmin && !isTakeaway) {
      const lookupName = normalizedTable || rawTableStr;
      if (!lookupName) {
        return NextResponse.json(
          { error: "Invalid dining table. Please choose an active dining table." },
          { status: 400 }
        );
      }

      const { data: activeTableRow, error: tableCheckErr } = await supabaseAdmin
        .from("restaurant_tables")
        .select("id, table_number, is_active")
        .ilike("table_number", escapeLikePattern(lookupName))
        .eq("is_active", true)
        .maybeSingle();

      if (!tableCheckErr) {
        if (!activeTableRow) {
          return NextResponse.json(
            { error: `${lookupName} is not an active dining table. Please scan a valid table QR.` },
            { status: 400 }
          );
        }
        normalizedTable = activeTableRow.table_number as TableNumber;
      }
    }

    if (!normalizedTable) {
      return NextResponse.json(
        { error: "Invalid dining table. Please choose a valid dining table." },
        { status: 400 }
      );
    }

    // 2. Mandatory customer name & 10-digit phone verification (sanitized)
    const trimmedName = sanitizeText(body.customerName, 80);
    const cleanPhone = sanitizePhone(body.customerPhone);
    const sanitizedNotes = sanitizeText(body.notes, 300);

    if (!trimmedName) {
      return NextResponse.json(
        { error: "Please enter your name to place an order." },
        { status: 400 }
      );
    }

    if (cleanPhone.length < 10) {
      return NextResponse.json(
        { error: "A valid 10-digit mobile number is required to place an order." },
        { status: 400 }
      );
    }

    // 3. Validate payment method (Takeaway orders only allow Pay Online via UPI)
    if (isTakeaway && body.paymentMethod !== "upi_online") {
      return NextResponse.json(
        { error: "Takeaway orders only support Pay Online via UPI." },
        { status: 400 }
      );
    }
    const paymentMethod: PaymentMethod =
      isTakeaway ? "upi_online" : body.paymentMethod === "upi_online" ? "upi_online" : "counter";

    // 4. Duplicate submission protection via Idempotency Key
    if (idempotencyKey && supabaseAdmin) {
      try {
        const { data: existingOrder, error: existingOrderError } = await supabaseAdmin
          .from("orders")
          .select("*, order_items (*)")
          .eq("idempotency_key", idempotencyKey)
          .maybeSingle();

        if (!existingOrderError && existingOrder) {
          const formattedExisting: Order = {
            id: existingOrder.id,
            orderNumber: existingOrder.order_number,
            tableNumber: (existingOrder.table_number as TableNumber) || normalizedTable,
            items: ((existingOrder.order_items as unknown as Array<{
              id: string;
              menu_item_id: string | null;
              item_name: string;
              unit_price_paise: number;
              quantity: number;
              diet_type: string;
              selected_variant?: MenuItemVariant | null;
              selected_addons?: Array<{ name: string; price_paise: number }>;
              special_instructions?: string | null;
            }>) || []).map((oi) => ({
              id: oi.id,
              menuItemId: oi.menu_item_id || "",
              name: oi.item_name,
              price: paiseToRupees(oi.unit_price_paise),
              pricePaise: oi.unit_price_paise,
              quantity: oi.quantity,
              dietType: (oi.diet_type as DietType) || "veg",
              selectedVariant: oi.selected_variant || undefined,
              selectedAddOns: oi.selected_addons?.map((a) => ({
                name: a.name,
                price: paiseToRupees(a.price_paise),
              })),
              specialInstructions: oi.special_instructions || undefined,
            })),
            subtotal: paiseToRupees(existingOrder.subtotal_paise),
            tax: paiseToRupees(existingOrder.tax_paise),
            total: paiseToRupees(existingOrder.total_paise),
            subtotalPaise: existingOrder.subtotal_paise,
            taxPaise: existingOrder.tax_paise,
            totalPaise: existingOrder.total_paise,
            status: normalizeOrderStatus(existingOrder.status),
            paymentMethod: existingOrder.payment_method,
            paymentStatus: normalizePaymentStatus(existingOrder.payment_status),
            customerName: existingOrder.customer_name || undefined,
            customerPhone: existingOrder.customer_phone || undefined,
            notes: existingOrder.notes || undefined,
            idempotencyKey: existingOrder.idempotency_key || undefined,
            createdAt: existingOrder.created_at,
            updatedAt: existingOrder.updated_at,
          };

          return NextResponse.json(
            { order: formattedExisting, duplicated: true },
            { status: 200 }
          );
        }
      } catch (err) {
        console.warn("Idempotency lookup error:", err);
      }
    }

    // 5. Query DB catalog to validate existence and availability
    interface DbMenuItemWithRelations {
      id: string;
      name: string;
      price_paise: number;
      diet_type: string;
      is_available: boolean;
      description?: string;
      tags?: string[];
      category?: { name?: string } | Array<{ name?: string }> | null;
      menu_variants?: Array<{
        id: string;
        name: string;
        price_paise: number;
        is_available: boolean;
      }>;
      menu_addons?: Array<{
        id: string;
        name: string;
        price_paise: number;
        is_available: boolean;
      }>;
    }

    const dbMenuItemsMap = new Map<string, DbMenuItemWithRelations>();
    if (supabaseAdmin) {
      const uuidItemIds = body.items
        .map((i) => i.menuItemId)
        .filter((id): id is string => isValidUuid(id));

      if (uuidItemIds.length > 0) {
        try {
          const { data: dbItems } = await supabaseAdmin
            .from("menu_items")
            .select(`
              id,
              name,
              price_paise,
              diet_type,
              is_available,
              tags,
              category:menu_categories (name),
              menu_variants (id, name, price_paise, is_available),
              menu_addons (id, name, price_paise, is_available)
            `)
            .in("id", uuidItemIds);

          if (dbItems) {
            dbItems.forEach((it) => dbMenuItemsMap.set(it.id, it as unknown as DbMenuItemWithRelations));
          }
        } catch (dbErr) {
          console.warn("Failed querying database menu_items for order validation:", dbErr);
        }
      }
    }

    // 6. Strict Zero-Trust Price & Availability Validation
    let subtotalPaise = 0;
    let packingChargesPaise = 0;
    const takeawayItemsForParcel: Array<{ name?: string; categoryName?: string; categoryId?: string }> = [];
    const validatedItems: OrderItem[] = [];
    const dbOrderItemsToInsert: {
      menu_item_id: string | null;
      item_name: string;
      unit_price_paise: number;
      quantity: number;
      diet_type: string;
      selected_variant: MenuItemVariant | null;
      selected_addons: { name: string; price_paise: number }[];
      special_instructions: string | null;
      total_price_paise: number;
    }[] = [];

    for (const rawItem of body.items) {
      const parsedQty = Number(rawItem.quantity);
      const quantity = Number.isFinite(parsedQty)
        ? Math.min(100, Math.max(1, Math.floor(parsedQty)))
        : 1;
      let basePricePaise = 0;
      let itemName = rawItem.name || "Item";
      let dietType: DietType = rawItem.dietType || "veg";
      let isItemAvailable = true;

      const dbItem = dbMenuItemsMap.get(rawItem.menuItemId);
      const mockItem = MOCK_MENU_ITEMS.find((m) => m.id === rawItem.menuItemId);
      const nameMatch = !dbItem && !mockItem && rawItem.name
        ? Array.from(dbMenuItemsMap.values()).find((it) => it.name.toLowerCase() === rawItem.name?.toLowerCase()) ||
          MOCK_MENU_ITEMS.find((m) => m.name.toLowerCase() === rawItem.name?.toLowerCase())
        : null;

      if (dbItem) {
        isItemAvailable = dbItem.is_available !== false;
        itemName = dbItem.name;
        dietType = (dbItem.diet_type as DietType) || "veg";
        basePricePaise = Number(dbItem.price_paise);
      } else if (mockItem) {
        isItemAvailable = mockItem.isAvailable !== false;
        itemName = mockItem.name;
        dietType = mockItem.dietType;
        basePricePaise = rupeesToPaise(mockItem.price);
      } else if (nameMatch) {
        itemName = nameMatch.name;
        basePricePaise = "price_paise" in nameMatch ? Number(nameMatch.price_paise) : rupeesToPaise(nameMatch.price);
        dietType = ("diet_type" in nameMatch ? nameMatch.diet_type : nameMatch.dietType || "veg") as DietType;
      } else {
        return NextResponse.json(
          { error: `Menu item "${itemName}" could not be verified on the server.` },
          { status: 400 }
        );
      }

      // AVAILABILITY GATE: Reject order if any item is marked unavailable
      if (!isItemAvailable) {
        return NextResponse.json(
          {
            error: `"${itemName}" is currently sold out and unavailable. Please remove it from your cart to proceed.`,
            unavailableItemId: rawItem.menuItemId,
          },
          { status: 400 }
        );
      }

      // Variant validation
      let resolvedVariant: MenuItemVariant | null = null;
      if (rawItem.selectedVariant) {
        // Look up variant in DB item or mock item
        if (dbItem?.menu_variants && dbItem.menu_variants.length > 0) {
          const dbVar = dbItem.menu_variants.find(
            (v) => v.id === rawItem.selectedVariant?.id || v.name.toLowerCase() === rawItem.selectedVariant?.name.toLowerCase()
          );
          if (dbVar) {
            if (dbVar.is_available === false) {
              return NextResponse.json(
                {
                  error: `Size/variant "${dbVar.name}" for "${itemName}" is currently sold out.`,
                  unavailableVariantId: dbVar.id,
                },
                { status: 400 }
              );
            }
            basePricePaise = Number(dbVar.price_paise);
            resolvedVariant = {
              id: dbVar.id,
              name: dbVar.name,
              price: paiseToRupees(dbVar.price_paise),
              isAvailable: true,
            };
          }
        } else if (mockItem?.variants && mockItem.variants.length > 0) {
          const mVar = mockItem.variants.find(
            (v) => v.id === rawItem.selectedVariant?.id || v.name.toLowerCase() === rawItem.selectedVariant?.name.toLowerCase()
          );
          if (mVar) {
            if (mVar.isAvailable === false) {
              return NextResponse.json(
                {
                  error: `Size/variant "${mVar.name}" for "${itemName}" is currently sold out.`,
                  unavailableVariantId: mVar.id,
                },
                { status: 400 }
              );
            }
            basePricePaise = rupeesToPaise(mVar.price);
            resolvedVariant = mVar;
          }
        }
      }

      // Add-ons validation in integer paise
      let addonsPaise = 0;
      const formattedAddons: { name: string; price_paise: number }[] = [];
      const uiAddons: { name: string; price: number }[] = [];

      if (Array.isArray(rawItem.selectedAddOns)) {
        for (const addon of rawItem.selectedAddOns) {
          const cleanAddonName = sanitizeText(addon?.name, 80);
          if (!cleanAddonName) continue;
          let addPricePaise = 0;
          // Look up in DB addons
          const dbAddon = dbItem?.menu_addons?.find(
            (a) => a.id === addon.id || a.name.toLowerCase() === cleanAddonName.toLowerCase()
          );
          if (dbAddon) {
            addPricePaise = Number(dbAddon.price_paise);
          } else {
            const mockAddon = mockItem?.addOnGroups
              ?.flatMap((g) => g.options)
              .find((a) => a.id === addon.id || a.name.toLowerCase() === cleanAddonName.toLowerCase());
            if (mockAddon) {
              addPricePaise = rupeesToPaise(mockAddon.price);
            }
          }

          addonsPaise += addPricePaise;
          formattedAddons.push({ name: cleanAddonName, price_paise: addPricePaise });
          uiAddons.push({ name: cleanAddonName, price: paiseToRupees(addPricePaise) });
        }
      }

      const unitTotalPaise = basePricePaise + addonsPaise;
      const itemTotalPaise = unitTotalPaise * quantity;
      subtotalPaise += itemTotalPaise;

      const dbCatName = Array.isArray(dbItem?.category)
        ? dbItem?.category[0]?.name
        : dbItem?.category?.name;
      if (isTakeaway) {
        takeawayItemsForParcel.push({
          name: itemName,
          categoryName: dbCatName || mockItem?.categoryName,
          categoryId: mockItem?.categoryId,
        });
      }
      const isParcel = !isTakeaway && Boolean(rawItem.isParcel);
      const parcelChargePaisePerUnit = isParcel
        ? getItemParcelChargePaise(itemName, dbCatName || mockItem?.categoryName, mockItem?.categoryId)
        : 0;
      const itemParcelPaise = parcelChargePaisePerUnit * quantity;
      packingChargesPaise += itemParcelPaise;

      const sanitizedInstr = sanitizeText(rawItem.specialInstructions, 200);
      const combinedInstructions = isParcel
        ? sanitizedInstr
          ? `[PARCEL] ${sanitizedInstr}`
          : "[PARCEL]"
        : sanitizedInstr || undefined;

      const orderItemId = `oi-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

      const comboTags = (dbItem?.tags || []).filter((t: string) => t.startsWith("combo:")).map((t: string) => t.replace(/^combo:/, ""));
      const comboIncludes = rawItem.comboIncludes || 
        mockItem?.comboIncludes || 
        (comboTags.length > 0 ? comboTags : undefined) ||
        (mockItem?.description?.includes("+") ? mockItem.description.split("+").map((s: string) => s.trim()).filter(Boolean) : undefined);
      const isCombo = Boolean(rawItem.isCombo || mockItem?.isCombo || (comboIncludes && comboIncludes.length > 0));

      validatedItems.push({
        id: orderItemId,
        menuItemId: rawItem.menuItemId,
        name: resolvedVariant ? `${itemName} (${resolvedVariant.name})` : itemName,
        price: paiseToRupees(unitTotalPaise),
        pricePaise: unitTotalPaise,
        quantity,
        dietType,
        selectedVariant: resolvedVariant || undefined,
        selectedAddOns: uiAddons.length > 0 ? uiAddons : undefined,
        specialInstructions: combinedInstructions,
        isCombo,
        comboIncludes,
        isParcel,
        parcelCharge: paiseToRupees(itemParcelPaise),
      });

      const isUuid = isValidUuid(rawItem.menuItemId);

      dbOrderItemsToInsert.push({
        menu_item_id: isUuid ? rawItem.menuItemId : null,
        item_name: resolvedVariant ? `${itemName} (${resolvedVariant.name})` : itemName,
        unit_price_paise: unitTotalPaise,
        quantity,
        diet_type: dietType,
        selected_variant: resolvedVariant,
        selected_addons: formattedAddons,
        special_instructions: combinedInstructions || null,
        total_price_paise: itemTotalPaise + itemParcelPaise,
      });
    }

    // 7. No GST (GST removed per cafe policy), include server-verified parcel packing charges
    if (isTakeaway) {
      packingChargesPaise = getTakeawayFlatParcelChargePaise(takeawayItemsForParcel);
    }
    const taxPaise = 0;
    const totalPaise = subtotalPaise + packingChargesPaise;

    const subtotalRupees = paiseToRupees(subtotalPaise);
    const taxRupees = paiseToRupees(taxPaise);
    const packingRupees = paiseToRupees(packingChargesPaise);
    const totalRupees = paiseToRupees(totalPaise);

    // 8. Human-readable unique sequential Order Number (DRP-date-order, e.g. DRP-YYYYMMDD-001)
    const orderNumber = await generateNextOrderNumber(supabaseAdmin);
    const nowIso = new Date().toISOString();
    let createdOrderId = `ord-${Date.now()}`;

    // 9. Atomic Transactional Persistence in Supabase
    if (supabaseAdmin) {
      let transactionSucceeded = false;

      // Method A: Call atomic stored procedure `create_order_transaction`
      try {
        const { data: rpcResult, error: rpcError } = await supabaseAdmin.rpc(
          "create_order_transaction",
          {
            p_order_number: orderNumber,
            p_table_number: normalizedTable,
            p_payment_method: paymentMethod,
            p_payment_status: "PENDING",
            p_subtotal_paise: subtotalPaise,
            p_tax_paise: taxPaise,
            p_total_paise: totalPaise,
            p_customer_name: trimmedName || null,
            p_customer_phone: cleanPhone || null,
            p_notes: sanitizedNotes || null,
            p_idempotency_key: idempotencyKey || null,
            p_items: dbOrderItemsToInsert,
            p_order_status: "NEW",
          }
        );

        if (!rpcError && rpcResult?.order_id) {
          createdOrderId = rpcResult.order_id;
          transactionSucceeded = true;
        } else if (rpcError) {
          console.warn("create_order_transaction RPC call failed, falling back to direct table inserts:", rpcError);
        }
      } catch (rpcEx) {
        console.warn("Exception invoking create_order_transaction RPC:", rpcEx);
      }

      // Method B: Direct insert fallback if RPC is not present or failed
      if (!transactionSucceeded) {
        try {
          const { data: tableData } = await supabaseAdmin
            .from("restaurant_tables")
            .select("id")
            .eq("table_number", normalizedTable)
            .maybeSingle();

          const tableId = tableData?.id || null;

          let orderRow: { id: string } | null = null;
          let orderInsertError: { message?: string } | null = null;

          const primaryOrderInsert = await supabaseAdmin
            .from("orders")
            .insert({
              order_number: orderNumber,
              table_id: tableId,
              table_number: normalizedTable,
              status: "NEW",
              payment_method: paymentMethod,
              payment_status: "PENDING",
              subtotal_paise: subtotalPaise,
              tax_paise: taxPaise,
              total_paise: totalPaise,
              customer_name: trimmedName || null,
              customer_phone: cleanPhone || null,
              notes: sanitizedNotes || null,
              idempotency_key: idempotencyKey || null,
            })
            .select("id, created_at, updated_at")
            .single();

          orderRow = primaryOrderInsert.data;
          orderInsertError = primaryOrderInsert.error;

          // If idempotency_key column does not exist yet, retry without it
          if (orderInsertError && orderInsertError.message?.toLowerCase().includes("idempotency_key")) {
            const retryOrderInsert = await supabaseAdmin
              .from("orders")
              .insert({
                order_number: orderNumber,
                table_id: tableId,
                table_number: normalizedTable,
                status: "NEW",
                payment_method: paymentMethod,
                payment_status: "PENDING",
                subtotal_paise: subtotalPaise,
                tax_paise: taxPaise,
                total_paise: totalPaise,
                customer_name: trimmedName || null,
                customer_phone: cleanPhone || null,
                notes: sanitizedNotes || null,
              })
              .select("id, created_at, updated_at")
              .single();
            orderRow = retryOrderInsert.data;
            orderInsertError = retryOrderInsert.error;
          }

          if (!orderInsertError && orderRow) {
            createdOrderId = orderRow.id;

            const itemsPayload = dbOrderItemsToInsert.map((item) => ({
              ...item,
              order_id: createdOrderId,
            }));

            const { error: itemsError } = await supabaseAdmin.from("order_items").insert(itemsPayload);
            // If selected_variant column does not exist yet, retry without it
            if (itemsError && itemsError.message?.toLowerCase().includes("selected_variant")) {
              const strippedItems = itemsPayload.map((item) => {
                const copy = { ...item };
                delete (copy as { selected_variant?: unknown }).selected_variant;
                return copy;
              });
              await supabaseAdmin.from("order_items").insert(strippedItems);
            }

            await supabaseAdmin.from("payments").insert({
              order_id: createdOrderId,
              payment_method: paymentMethod,
              amount_paise: totalPaise,
              status: "PENDING",
              provider: paymentMethod === "counter" ? "counter" : "razorpay",
            });

            if (tableId) {
              await supabaseAdmin
                .from("restaurant_tables")
                .update({ status: "occupied", updated_at: new Date().toISOString() })
                .eq("id", tableId);
            }
          }
        } catch (dbErr) {
          console.error("Direct Supabase order insert fallback error:", dbErr);
        }
      }
    }

    const createdOrder: Order = {
      id: createdOrderId,
      orderNumber,
      tableNumber: normalizedTable as TableNumber,
      items: validatedItems,
      subtotal: subtotalRupees,
      tax: taxRupees,
      packingCharges: packingRupees,
      total: totalRupees,
      subtotalPaise,
      taxPaise,
      totalPaise,
      status: "NEW",
      paymentMethod,
      paymentStatus: "PENDING",
      customerName: trimmedName || undefined,
      customerPhone: cleanPhone || undefined,
      notes: sanitizedNotes || undefined,
      idempotencyKey: idempotencyKey || undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    return NextResponse.json(
      {
        order: createdOrder,
        paise: {
          subtotal: subtotalPaise,
          tax: taxPaise,
          total: totalPaise,
        },
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    console.error("Orders API error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const session = getStaffSessionFromRequest(req);
    const singleOrderId = req.nextUrl.searchParams.get("orderId")?.trim() || "";

    if (!session && !singleOrderId) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    if (!session && singleOrderId) {
      if (!isValidUuid(singleOrderId)) {
        return NextResponse.json({ error: "Valid orderId UUID is required" }, { status: 400 });
      }
      const ip = getClientIp(req);
      const rl = checkRateLimit(`get-order:${ip}`, 60, 60 * 1000);
      if (!rl.allowed) {
        return NextResponse.json(
          { error: "Too many requests. Please wait a moment." },
          { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
        );
      }
    }

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ orders: [], message: "Supabase not configured, running in local mode" });
    }

    let query = supabaseAdmin
      .from("orders")
      .select("*, order_items (*)")
      .order("created_at", { ascending: false });

    if (!session && singleOrderId) {
      query = query.eq("id", singleOrderId).limit(1);
    } else {
      query = query.limit(250);
    }

    const { data: ordersData, error: ordersError } = await query;

    if (ordersError) {
      console.error("Error fetching orders:", ordersError);
      return NextResponse.json({ error: safeServerError(ordersError, "Failed to fetch orders") }, { status: 500 });
    }

    const formattedOrders: Order[] = (ordersData || []).map((row) => ({
      id: row.id,
      orderNumber: row.order_number,
      tableNumber: (row.table_number as TableNumber) || "Table 01",
      items: ((row.order_items as unknown as Array<{
        id: string;
        menu_item_id: string | null;
        item_name: string;
        unit_price_paise: number;
        quantity: number;
        diet_type: string;
        selected_variant?: MenuItemVariant | null;
        selected_addons?: Array<{ name: string; price_paise: number }>;
        special_instructions?: string | null;
      }>) || []).map((oi) => {
        const cleanName = oi.item_name.replace(/\s*\([^)]*\)$/, "").trim();
        const matchedMock = MOCK_MENU_ITEMS.find((m) => m.id === oi.menu_item_id || m.name.toLowerCase() === cleanName.toLowerCase());
        const comboIncludes = matchedMock?.comboIncludes || (matchedMock?.description?.includes("+") ? matchedMock.description.split("+").map((s) => s.trim()).filter(Boolean) : undefined);
        const isCombo = Boolean(matchedMock?.isCombo || (comboIncludes && comboIncludes.length > 0) || oi.item_name.toLowerCase().includes("combo"));

        return {
          id: oi.id,
          menuItemId: oi.menu_item_id || "",
          name: oi.item_name,
          price: paiseToRupees(oi.unit_price_paise),
          pricePaise: oi.unit_price_paise,
          quantity: oi.quantity,
          dietType: (oi.diet_type as DietType) || "veg",
          selectedVariant: oi.selected_variant || undefined,
          selectedAddOns: oi.selected_addons?.map((a) => ({
            name: a.name,
            price: paiseToRupees(a.price_paise),
          })),
          specialInstructions: oi.special_instructions || undefined,
          isCombo,
          comboIncludes,
        };
      }),
      subtotal: paiseToRupees(row.subtotal_paise),
      tax: paiseToRupees(row.tax_paise),
      total: paiseToRupees(row.total_paise),
      subtotalPaise: row.subtotal_paise,
      taxPaise: row.tax_paise,
      totalPaise: row.total_paise,
      status: normalizeOrderStatus(row.status),
      paymentMethod: row.payment_method,
      paymentStatus: normalizePaymentStatus(row.payment_status),
      customerName: session ? row.customer_name || undefined : undefined,
      customerPhone: session ? row.customer_phone || undefined : undefined,
      notes: row.notes || undefined,
      idempotencyKey: session ? row.idempotency_key || undefined : undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

    return NextResponse.json({ orders: formattedOrders });
  } catch (err: unknown) {
    console.error("Orders API error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const csrfErr = verifyStaffCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const session = getStaffSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`orders-patch:${ip}`, 120, 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const body = await req.json();
    const { orderId, status, paymentStatus, paymentMethod } = body;

    if (!orderId || typeof orderId !== "string") {
      return NextResponse.json({ error: "orderId is required" }, { status: 400 });
    }

    const ALLOWED_ORDER_STATUSES = new Set(["NEW", "ACCEPTED", "PREPARING", "READY", "SERVED", "COMPLETED", "CANCELLED"]);
    const ALLOWED_PAYMENT_STATUSES = new Set(["PENDING", "PAID", "FAILED", "REFUNDED", "CANCELLED"]);

    if (status !== undefined) {
      const rawStatusUpper = String(status).trim().toUpperCase();
      if (rawStatusUpper !== "RECEIVED" && rawStatusUpper !== "CANCELED" && !ALLOWED_ORDER_STATUSES.has(rawStatusUpper)) {
        return NextResponse.json({ error: "Invalid order status value." }, { status: 400 });
      }
    }

    if (paymentStatus !== undefined) {
      const rawPayUpper = String(paymentStatus).trim().toUpperCase();
      if (rawPayUpper !== "CANCELED" && !ALLOWED_PAYMENT_STATUSES.has(rawPayUpper)) {
        return NextResponse.json({ error: "Invalid payment status value." }, { status: 400 });
      }
    }

    const normalizedNextStatus = status ? normalizeOrderStatus(status) : null;
    const normalizedPaymentMethod =
      paymentMethod === "counter" || paymentMethod === "upi_online" ? paymentMethod : null;
    if (
      session.role !== "superadmin" &&
      (paymentStatus !== undefined || normalizedPaymentMethod !== null || normalizedNextStatus === "CANCELLED")
    ) {
      return NextResponse.json(
        { error: "Forbidden: Only SuperAdmin can modify payment status or cancel orders" },
        { status: 403 }
      );
    }

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (status) {
      updates.status = normalizedNextStatus;
    }

    if (paymentStatus) {
      updates.payment_status = normalizePaymentStatus(paymentStatus);
    }

    if (normalizedPaymentMethod) {
      updates.payment_method = normalizedPaymentMethod;
    }

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({
        success: true,
        message: "Updated in offline mode",
        updates,
      });
    }

    // Match by UUID id if valid UUID format, otherwise match by sanitized human order_number
    const cleanOrderId = sanitizeText(orderId, 80);
    const isUuid = isValidUuid(cleanOrderId);

    // Prevent non-SuperAdmin (kitchen) from re-opening completed or cancelled orders
    if (session.role !== "superadmin" && normalizedNextStatus && normalizedNextStatus !== "COMPLETED") {
      const { data: existingState } = await (isUuid
        ? supabaseAdmin.from("orders").select("status").eq("id", cleanOrderId)
        : supabaseAdmin.from("orders").select("status").eq("order_number", cleanOrderId)
      ).maybeSingle();

      const currentOrdSt = existingState ? normalizeOrderStatus(existingState.status) : null;
      if (currentOrdSt === "COMPLETED" || currentOrdSt === "CANCELLED") {
        return NextResponse.json(
          { error: "Forbidden: Only SuperAdmin can re-open completed or cancelled orders" },
          { status: 403 }
        );
      }
    }

    // When cancelling an order, also move unpaid PENDING/FAILED payment status to CANCELLED
    if (normalizedNextStatus === "CANCELLED" && !paymentStatus) {
      const { data: currentOrder } = await (isUuid
        ? supabaseAdmin.from("orders").select("payment_status").eq("id", cleanOrderId)
        : supabaseAdmin.from("orders").select("payment_status").eq("order_number", cleanOrderId)
      ).maybeSingle();

      const currentPaySt = normalizePaymentStatus(currentOrder?.payment_status);
      if (currentPaySt !== "PAID" && currentPaySt !== "REFUNDED") {
        updates.payment_status = "CANCELLED";
      }
    }

    const query = isUuid
      ? supabaseAdmin.from("orders").update(updates).eq("id", cleanOrderId)
      : supabaseAdmin.from("orders").update(updates).eq("order_number", cleanOrderId);

    const { data, error } = await query.select().maybeSingle();

    if (error) {
      console.warn("Could not update order in Supabase:", error.message);
      // Still return success for local mock orders so UI buttons remain responsive
      return NextResponse.json({
        success: true,
        warning: safeServerError(error, "Could not update order in database"),
        updates,
      });
    }

    // Also sync the payments table so payments ledger immediately reflects status/cancellations
    const resolvedPaymentUpdate = updates.payment_status
      ? normalizePaymentStatus(String(updates.payment_status))
      : null;

    if (data?.id && (resolvedPaymentUpdate || normalizedPaymentMethod)) {
      try {
        const payUpdates: Record<string, unknown> = {
          updated_at: new Date().toISOString(),
        };
        if (resolvedPaymentUpdate) {
          payUpdates.status = resolvedPaymentUpdate;
          payUpdates.settled_at = resolvedPaymentUpdate === "PAID" ? new Date().toISOString() : null;
        }
        if (normalizedPaymentMethod) {
          payUpdates.payment_method = normalizedPaymentMethod;
          payUpdates.provider = normalizedPaymentMethod === "counter" ? "counter" : "razorpay";
        }
        let payQuery = supabaseAdmin
          .from("payments")
          .update(payUpdates)
          .eq("order_id", data.id);

        if (resolvedPaymentUpdate === "CANCELLED") {
          payQuery = payQuery.neq("status", "PAID").neq("status", "paid");
        }

        await payQuery;
      } catch (pErr) {
        console.warn("Could not sync payments status:", pErr);
      }
    }

    return NextResponse.json({
      success: true,
      order: data || { id: orderId, ...updates },
    });
  } catch (err: unknown) {
    console.error("Orders API error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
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
    const rl = checkRateLimit(`orders-delete:${ip}`, 30, 5 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const { searchParams } = new URL(req.url);
    const orderId = searchParams.get("orderId");
    const clearAll = searchParams.get("all") === "true";

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ success: true, message: "Cleared in offline mode" });
    }

    if (clearAll) {
      // 1. Fetch all payment IDs and purge them by explicit ID list
      const { data: allP } = await supabaseAdmin.from("payments").select("id");
      const pIds = (allP || []).map((x: { id: string }) => x.id);
      let pErr = null;
      if (pIds.length > 0) {
        const { error } = await supabaseAdmin.from("payments").delete().in("id", pIds);
        pErr = error;
      }

      // 2. Fetch all order IDs and purge order_items and orders
      const { data: allO } = await supabaseAdmin.from("orders").select("id");
      const oIds = (allO || []).map((x: { id: string }) => x.id);
      let oErr = null;
      if (oIds.length > 0) {
        await supabaseAdmin.from("order_items").delete().in("order_id", oIds);
        const { error } = await supabaseAdmin.from("orders").delete().in("id", oIds);
        oErr = error;
      }

      // 3. Broad cleanup for any remaining rows
      await supabaseAdmin.from("order_items").delete().not("id", "is", null);
      await supabaseAdmin.from("payments").delete().not("id", "is", null);
      await supabaseAdmin.from("orders").delete().not("id", "is", null);

      await supabaseAdmin
        .from("restaurant_tables")
        .update({ status: "available" })
        .not("id", "is", null);

      return NextResponse.json({
        success: true,
        message: "All orders and payments purged successfully.",
        purgedPayments: pIds.length,
        purgedOrders: oIds.length,
        paymentError: pErr ? safeServerError(pErr, "Failed to delete payments") : null,
        orderError: oErr ? safeServerError(oErr, "Failed to delete orders") : null,
      });
    }

    if (orderId) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId);
      if (isUuid) {
        await supabaseAdmin.from("order_items").delete().eq("order_id", orderId);
        await supabaseAdmin.from("payments").delete().eq("order_id", orderId);
        await supabaseAdmin.from("orders").delete().eq("id", orderId);
      } else {
        const { data: matched } = await supabaseAdmin
          .from("orders")
          .select("id")
          .eq("order_number", orderId)
          .maybeSingle();

        if (matched?.id) {
          await supabaseAdmin.from("order_items").delete().eq("order_id", matched.id);
          await supabaseAdmin.from("payments").delete().eq("order_id", matched.id);
          await supabaseAdmin.from("orders").delete().eq("id", matched.id);
        }
      }
      return NextResponse.json({ success: true, message: `Order ${orderId} deleted.` });
    }

    return NextResponse.json({ error: "Missing orderId or all=true parameter" }, { status: 400 });
  } catch (err: unknown) {
    console.error("Orders API error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}
