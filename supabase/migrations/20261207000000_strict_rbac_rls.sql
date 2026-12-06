-- ==============================================================================
-- DROPOUT CAFE & RESTRO - Strict RBAC & RLS Hardening Migration
-- Fixes privilege escalation on profiles, enforces active role membership in
-- is_staff() / is_superadmin(), restricts admin tables & storage uploads to
-- SuperAdmin, and blocks unauthenticated direct writes across all tables.
-- ==============================================================================

-- 1. Enforce active staff role check in public.is_staff()
CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS BOOLEAN AS $$
BEGIN
    IF auth.role() = 'service_role' THEN
        RETURN TRUE;
    END IF;
    IF auth.role() <> 'authenticated' OR auth.uid() IS NULL THEN
        RETURN FALSE;
    END IF;
    RETURN EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.is_active = TRUE
          AND lower(p.role) IN ('superadmin', 'admin', 'manager', 'kitchen', 'head_chef', 'barista')
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 2. Dedicated SuperAdmin verification helper
CREATE OR REPLACE FUNCTION public.is_superadmin()
RETURNS BOOLEAN AS $$
BEGIN
    IF auth.role() = 'service_role' THEN
        RETURN TRUE;
    END IF;
    IF auth.role() <> 'authenticated' OR auth.uid() IS NULL THEN
        RETURN FALSE;
    END IF;
    RETURN EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.is_active = TRUE
          AND lower(p.role) IN ('superadmin', 'admin', 'manager')
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 3. Prevent self-escalation on public.profiles (users cannot alter their own role or is_active)
DROP POLICY IF EXISTS "Staff update own profile" ON public.profiles;
CREATE POLICY "Staff update own profile" ON public.profiles
    FOR UPDATE
    USING (auth.uid() = id)
    WITH CHECK (
        auth.uid() = id
        AND role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid())
        AND is_active = (SELECT p.is_active FROM public.profiles p WHERE p.id = auth.uid())
    );

-- 4. Restrict Admin-only tables to public.is_superadmin() for writes
DROP POLICY IF EXISTS "Staff manage cafe settings" ON public.cafe_settings;
CREATE POLICY "Staff manage cafe settings" ON public.cafe_settings
    FOR ALL USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

DROP POLICY IF EXISTS "Staff manage tables" ON public.restaurant_tables;
CREATE POLICY "Staff manage tables" ON public.restaurant_tables
    FOR ALL USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

DROP POLICY IF EXISTS "Staff manage categories" ON public.menu_categories;
CREATE POLICY "Staff manage categories" ON public.menu_categories
    FOR ALL USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

DROP POLICY IF EXISTS "Staff manage menu items" ON public.menu_items;
CREATE POLICY "Staff manage menu items" ON public.menu_items
    FOR ALL USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

DROP POLICY IF EXISTS "Staff manage menu variants" ON public.menu_variants;
CREATE POLICY "Staff manage menu variants" ON public.menu_variants
    FOR ALL USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

DROP POLICY IF EXISTS "Staff manage menu addons" ON public.menu_addons;
CREATE POLICY "Staff manage menu addons" ON public.menu_addons
    FOR ALL USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

-- 5. Payments & Orders RBAC: Kitchen can read & update status (via API), only SuperAdmin manages payments or deletes orders
DROP POLICY IF EXISTS "Staff manage payments" ON public.payments;
CREATE POLICY "Staff manage payments" ON public.payments
    FOR ALL USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

DROP POLICY IF EXISTS "Staff manage orders" ON public.orders;
DROP POLICY IF EXISTS "Staff select orders" ON public.orders;
DROP POLICY IF EXISTS "Staff insert orders" ON public.orders;
DROP POLICY IF EXISTS "Staff update orders" ON public.orders;
DROP POLICY IF EXISTS "Staff delete orders" ON public.orders;

CREATE POLICY "Staff select orders" ON public.orders
    FOR SELECT USING (public.is_staff());
CREATE POLICY "Staff update orders" ON public.orders
    FOR UPDATE USING (public.is_staff()) WITH CHECK (public.is_staff());
CREATE POLICY "SuperAdmin manage orders" ON public.orders
    FOR ALL USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

-- 6. Feedback: Block direct client inserts (must go through rate-limited /api/feedback); SuperAdmin only read/manage
DROP POLICY IF EXISTS "Staff view feedback" ON public.table_feedback;
DROP POLICY IF EXISTS "Staff update feedback" ON public.table_feedback;
DROP POLICY IF EXISTS "Staff delete feedback" ON public.table_feedback;
DROP POLICY IF EXISTS "SuperAdmin manage feedback" ON public.table_feedback;

CREATE POLICY "SuperAdmin manage feedback" ON public.table_feedback
    FOR ALL USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

-- 7. Storage (menu-images): Restrict direct Supabase Storage uploads to SuperAdmin only
DROP POLICY IF EXISTS "Staff can upload menu images" ON storage.objects;
CREATE POLICY "Staff can upload menu images" ON storage.objects
    FOR INSERT WITH CHECK (bucket_id = 'menu-images' AND public.is_superadmin());
