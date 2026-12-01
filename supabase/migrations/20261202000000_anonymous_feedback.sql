-- ==============================================================================
-- DROPOUT CAFE & RESTRO - Anonymous Table Feedback System
-- Stores anonymous guest feedback tied to table number & dish without PII.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.table_feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    table_number VARCHAR(30) NOT NULL,
    dish_name VARCHAR(150) NOT NULL DEFAULT 'Overall Experience',
    menu_item_id VARCHAR(100),
    rating INT NOT NULL CHECK (rating >= 1 AND rating <= 5),
    tags TEXT[] NOT NULL DEFAULT '{}'::text[],
    comment TEXT NOT NULL,
    is_resolved BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_table_feedback_created ON public.table_feedback(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_table_feedback_table ON public.table_feedback(table_number);
CREATE INDEX IF NOT EXISTS idx_table_feedback_rating ON public.table_feedback(rating);
CREATE INDEX IF NOT EXISTS idx_table_feedback_resolved ON public.table_feedback(is_resolved);

ALTER TABLE public.table_feedback ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff view feedback" ON public.table_feedback;
CREATE POLICY "Staff view feedback" ON public.table_feedback
    FOR SELECT USING (public.is_staff());

DROP POLICY IF EXISTS "Staff update feedback" ON public.table_feedback;
CREATE POLICY "Staff update feedback" ON public.table_feedback
    FOR UPDATE USING (public.is_staff());

DROP POLICY IF EXISTS "Staff delete feedback" ON public.table_feedback;
CREATE POLICY "Staff delete feedback" ON public.table_feedback
    FOR DELETE USING (public.is_staff());
