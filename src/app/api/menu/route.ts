import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getStaffSessionFromRequest, isDirectBrowserDocumentRequest, directBrowserBlockedResponse } from "@/lib/auth/staff-session";
import { isValidUuid, safeServerError, sanitizeImageUrl, sanitizeText } from "@/lib/security/sanitize";
import { paiseToRupees, rupeesToPaise } from "@/lib/utils";
import { MenuItem, MenuItemVariant, AddOnOption, AddOnGroup, DietType } from "@/types";

export const dynamic = "force-dynamic";

function requireSuperAdmin(req: NextRequest): NextResponse | null {
  const session = getStaffSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  if (session.role !== "superadmin") {
    return NextResponse.json({ error: "Forbidden: SuperAdmin access required" }, { status: 403 });
  }
  return null;
}

/**
 * GET /api/menu
 * Fetches all menu items (with categories, variants, and addons) and categories from Supabase via admin client
 */
export async function GET(req: NextRequest) {
  try {
    if (isDirectBrowserDocumentRequest(req)) {
      return directBrowserBlockedResponse();
    }

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({
        items: [],
        categories: [],
        message: "Supabase not configured, running in local memory fallback",
      });
    }

    const [itemsRes, catsRes] = await Promise.all([
      supabaseAdmin
        .from("menu_items")
        .select(`
          *,
          category:menu_categories (id, name, slug),
          menu_variants (*),
          menu_addons (*)
        `)
        .order("created_at", { ascending: true }),
      supabaseAdmin
        .from("menu_categories")
        .select("*")
        .order("display_order", { ascending: true }),
    ]);

    if (itemsRes.error) {
      console.warn("Supabase menu_items query error:", itemsRes.error);
      return NextResponse.json({ error: safeServerError(itemsRes.error, "Failed to load menu") }, { status: 500 });
    }

    const rawItems = itemsRes.data || [];
    const mappedItems: MenuItem[] = rawItems.map((item) => {
      const variants: MenuItemVariant[] = Array.isArray(item.menu_variants)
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

      const addons: AddOnOption[] = Array.isArray(item.menu_addons)
        ? item.menu_addons.map((a: { id: string; name: string; price_paise: number }) => ({
            id: a.id,
            name: a.name,
            price: paiseToRupees(a.price_paise),
          }))
        : [];

      const addOnGroups: AddOnGroup[] | undefined =
        addons.length > 0
          ? [
              {
                id: `grp-${item.id}`,
                title: "Customisations & Add-ons",
                options: addons,
              },
            ]
          : undefined;

      const comboTags = (item.tags || []).filter((t: string) => t.startsWith("combo:"));
      const comboIncludes = comboTags.map((t: string) => t.replace("combo:", ""));
      const isCombo = (item.tags || []).includes("is_combo") || comboIncludes.length > 0;

      return {
        id: item.id,
        name: item.name,
        description: item.description || "",
        price: paiseToRupees(item.price_paise),
        oldPrice: item.old_price_paise ? paiseToRupees(item.old_price_paise) : undefined,
        discountText: item.discount_text || undefined,
        categoryId: item.category_id || "",
        categoryName: item.category?.name || "General",
        dietType: (item.diet_type as DietType) || "veg",
        imageUrl: item.image_url || "/logo.png",
        isAvailable: item.is_available ?? true,
        isBestseller: item.is_bestseller ?? false,
        isChefSpecial: item.is_chef_special ?? false,
        preparationTimeMinutes: item.preparation_time_minutes || 15,
        portionSize: item.portion_size || undefined,
        tags: item.tags || [],
        isCombo,
        comboIncludes: comboIncludes.length > 0 ? comboIncludes : undefined,
        variants: variants.length > 0 ? variants : undefined,
        addOnGroups,
      };
    });

    return NextResponse.json({
      items: mappedItems,
      categories: catsRes.data || [],
    });
  } catch (err: unknown) {
    console.error("Menu GET error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

/**
 * POST /api/menu
 * Creates a new menu item, along with any variants and addons
 */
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
    const item = body as Omit<MenuItem, "id">;

    const cleanName = sanitizeText(item.name, 140);
    if (!cleanName || typeof item.price !== "number" || !Number.isFinite(item.price) || item.price < 0) {
      return NextResponse.json({ error: "Invalid item name or price" }, { status: 400 });
    }

    const comboTags = (item.comboIncludes || [])
      .map((c) => sanitizeText(c, 80))
      .filter(Boolean)
      .map((c) => `combo:${c}`);
    const baseTags = (item.tags || [])
      .map((t) => sanitizeText(t, 60))
      .filter((t) => t && !t.startsWith("combo:") && t !== "is_combo");
    const finalTags = item.isCombo || comboTags.length > 0
      ? [...baseTags, "is_combo", ...comboTags]
      : baseTags;

    const finalImageUrl = sanitizeImageUrl(item.imageUrl);

    const { data: createdRow, error: insertError } = await supabaseAdmin
      .from("menu_items")
      .insert({
        name: cleanName,
        description: sanitizeText(item.description, 400) || null,
        price_paise: rupeesToPaise(item.price),
        old_price_paise:
          item.oldPrice && Number.isFinite(item.oldPrice) && item.oldPrice > 0
            ? rupeesToPaise(item.oldPrice)
            : null,
        discount_text: sanitizeText(item.discountText, 50) || null,
        category_id: isValidUuid(item.categoryId) ? item.categoryId.trim() : null,
        diet_type: item.dietType || "veg",
        image_url: finalImageUrl,
        portion_size: sanitizeText(item.portionSize, 50) || null,
        is_available: item.isAvailable ?? true,
        is_bestseller: item.isBestseller ?? false,
        is_chef_special: item.isChefSpecial ?? false,
        preparation_time_minutes: Math.max(1, Math.min(180, Number(item.preparationTimeMinutes) || 15)),
        tags: finalTags,
      })
      .select()
      .single();

    if (insertError) {
      console.error("Error creating menu item in Supabase:", insertError);
      return NextResponse.json({ error: safeServerError(insertError, "Failed to create menu item") }, { status: 500 });
    }

    const itemId = createdRow.id;

    // Insert variants
    if (item.variants && item.variants.length > 0) {
      await supabaseAdmin.from("menu_variants").insert(
        item.variants.map((v, idx) => ({
          menu_item_id: itemId,
          name: v.name,
          price_paise: rupeesToPaise(v.price),
          is_default: v.isDefault || idx === 0,
          is_available: v.isAvailable ?? true,
          display_order: idx,
        }))
      );
    }

    // Insert add-ons
    const addOns = item.addOnGroups?.flatMap((g) => g.options) || [];
    if (addOns.length > 0) {
      await supabaseAdmin.from("menu_addons").insert(
        addOns.map((opt) => ({
          menu_item_id: itemId,
          name: opt.name,
          price_paise: rupeesToPaise(opt.price),
          is_available: true,
        }))
      );
    }

    return NextResponse.json({
      success: true,
      item: {
        ...item,
        id: itemId,
        imageUrl: finalImageUrl || "/logo.png",
      },
    });
  } catch (err: unknown) {
    console.error("Menu POST error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

/**
 * PATCH /api/menu
 * Updates an existing menu item, handles availability toggling, variants & addons sync
 */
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
    const { id, ...updates } = body;

    if (!id || typeof id !== "string") {
      return NextResponse.json({ error: "Missing item id" }, { status: 400 });
    }

    const payload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (updates.name !== undefined) payload.name = sanitizeText(updates.name, 140);
    if (updates.description !== undefined) payload.description = sanitizeText(updates.description, 400) || null;
    if (updates.price !== undefined) {
      const p = Number(updates.price);
      if (!Number.isFinite(p) || p < 0) {
        return NextResponse.json({ error: "Invalid price" }, { status: 400 });
      }
      payload.price_paise = rupeesToPaise(p);
    }
    if (updates.oldPrice !== undefined) {
      const op = Number(updates.oldPrice);
      payload.old_price_paise = updates.oldPrice && Number.isFinite(op) && op > 0 ? rupeesToPaise(op) : null;
    }
    if (updates.discountText !== undefined) payload.discount_text = sanitizeText(updates.discountText, 50) || null;
    if (updates.dietType !== undefined) payload.diet_type = updates.dietType;
    if (updates.imageUrl !== undefined) {
      payload.image_url = sanitizeImageUrl(updates.imageUrl);
    }
    if (updates.portionSize !== undefined) payload.portion_size = sanitizeText(updates.portionSize, 50) || null;
    if (updates.isAvailable !== undefined) payload.is_available = Boolean(updates.isAvailable);
    if (updates.isBestseller !== undefined) payload.is_bestseller = Boolean(updates.isBestseller);
    if (updates.isChefSpecial !== undefined) payload.is_chef_special = Boolean(updates.isChefSpecial);
    if (updates.preparationTimeMinutes !== undefined) {
      payload.preparation_time_minutes = Math.max(1, Math.min(180, Number(updates.preparationTimeMinutes) || 15));
    }
    if (updates.categoryId !== undefined) {
      payload.category_id = isValidUuid(updates.categoryId) ? updates.categoryId.trim() : null;
    }

    if (updates.tags !== undefined || updates.comboIncludes !== undefined || updates.isCombo !== undefined) {
      const comboTags = (updates.comboIncludes || [])
        .map((c: string) => sanitizeText(c, 80))
        .filter(Boolean)
        .map((c: string) => `combo:${c}`);
      const currentTags: string[] = updates.tags || [];
      const baseTags = currentTags
        .map((t: string) => sanitizeText(t, 60))
        .filter((t: string) => t && !t.startsWith("combo:") && t !== "is_combo");
      payload.tags = updates.isCombo || comboTags.length > 0
        ? [...baseTags, "is_combo", ...comboTags]
        : baseTags;
    }

    // Only update menu_items if it's a valid UUID (database item)
    if (isValidUuid(id)) {
      const { error: updateError } = await supabaseAdmin
        .from("menu_items")
        .update(payload)
        .eq("id", id);

      if (updateError) {
        console.error("Error updating menu_items row:", updateError);
        return NextResponse.json({ error: safeServerError(updateError, "Failed to update menu item") }, { status: 500 });
      }

      // Sync variants if provided
      if (updates.variants !== undefined) {
        await supabaseAdmin.from("menu_variants").delete().eq("menu_item_id", id);
        const variantsList: MenuItemVariant[] = updates.variants || [];
        if (variantsList.length > 0) {
          await supabaseAdmin.from("menu_variants").insert(
            variantsList.map((v, idx) => ({
              menu_item_id: id,
              name: v.name,
              price_paise: rupeesToPaise(v.price),
              is_default: v.isDefault || idx === 0,
              is_available: v.isAvailable ?? true,
              display_order: idx,
            }))
          );
        }
      }

      // Sync add-ons if provided
      if (updates.addOnGroups !== undefined) {
        await supabaseAdmin.from("menu_addons").delete().eq("menu_item_id", id);
        const addOnsList: AddOnOption[] = (updates.addOnGroups || []).flatMap((g: AddOnGroup) => g.options || []);
        if (addOnsList.length > 0) {
          await supabaseAdmin.from("menu_addons").insert(
            addOnsList.map((opt) => ({
              menu_item_id: id,
              name: opt.name,
              price_paise: rupeesToPaise(opt.price),
              is_available: true,
            }))
          );
        }
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error("Menu PATCH error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}

/**
 * DELETE /api/menu
 * Deletes a menu item and its variants/addons from Supabase
 */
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
    let id = searchParams.get("id");
    if (!id) {
      const body = await req.json().catch(() => ({}));
      id = body?.id;
    }

    if (!id || typeof id !== "string") {
      return NextResponse.json({ error: "Missing item id" }, { status: 400 });
    }

    if (isValidUuid(id)) {
      // Delete variants and addons first (in case cascading delete is not configured)
      await supabaseAdmin.from("menu_variants").delete().eq("menu_item_id", id);
      await supabaseAdmin.from("menu_addons").delete().eq("menu_item_id", id);
      const { error: delError } = await supabaseAdmin.from("menu_items").delete().eq("id", id);

      if (delError) {
        console.error("Error deleting menu item:", delError);
        return NextResponse.json({ error: safeServerError(delError, "Failed to delete menu item") }, { status: 500 });
      }
    }

    return NextResponse.json({ success: true, id });
  } catch (err: unknown) {
    console.error("Menu DELETE error:", err);
    return NextResponse.json({ error: safeServerError(err) }, { status: 500 });
  }
}
