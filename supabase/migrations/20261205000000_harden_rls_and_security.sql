-- ==============================================================================
-- DROPOUT CAFE & RESTRO - RLS Hardening Migration
-- Removes permissive anon write/read policies on orders, order_items, and payments.
-- All API routes use service_role (bypasses RLS) after authenticating requests.
-- ==============================================================================

DROP POLICY IF EXISTS "Public view order by ID" ON public.orders;
DROP POLICY IF EXISTS "Server insert orders" ON public.orders;
DROP POLICY IF EXISTS "Staff update orders" ON public.orders;
DROP POLICY IF EXISTS "Staff view orders" ON public.orders;
DROP POLICY IF EXISTS "Staff manage orders" ON public.orders;

CREATE POLICY "Staff manage orders" ON public.orders
    FOR ALL USING (public.is_staff()) WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "Public view order items" ON public.order_items;
DROP POLICY IF EXISTS "Server insert order items" ON public.order_items;
DROP POLICY IF EXISTS "Staff view order items" ON public.order_items;
DROP POLICY IF EXISTS "Staff manage order items" ON public.order_items;

CREATE POLICY "Staff manage order items" ON public.order_items
    FOR ALL USING (public.is_staff()) WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "Public view payment for own order" ON public.payments;
DROP POLICY IF EXISTS "Staff and Server manage payments" ON public.payments;
DROP POLICY IF EXISTS "Staff manage payments" ON public.payments;

CREATE POLICY "Staff manage payments" ON public.payments
    FOR ALL USING (public.is_staff()) WITH CHECK (public.is_staff());
