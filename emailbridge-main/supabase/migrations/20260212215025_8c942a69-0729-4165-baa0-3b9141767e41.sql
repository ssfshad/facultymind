
-- Add column to store the RFC 822 Message-ID header for proper email threading
ALTER TABLE public.emails ADD COLUMN IF NOT EXISTS message_id_header text;
