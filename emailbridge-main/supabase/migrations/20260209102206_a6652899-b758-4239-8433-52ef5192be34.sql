-- Enable realtime for emails table so dashboard updates live
ALTER PUBLICATION supabase_realtime ADD TABLE public.emails;