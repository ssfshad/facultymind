-- Add AI categorization columns to emails table
ALTER TABLE public.emails
ADD COLUMN ai_category text DEFAULT NULL,
ADD COLUMN ai_summary text DEFAULT NULL,
ADD COLUMN ai_processed_at timestamp with time zone DEFAULT NULL;

-- Add index for filtering by category
CREATE INDEX idx_emails_ai_category ON public.emails (user_id, ai_category);
