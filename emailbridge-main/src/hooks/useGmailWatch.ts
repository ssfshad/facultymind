import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

const PUBSUB_TOPIC = "projects/emailbridge-mvp/topics/gmail-notifications";

export function useGmailWatch() {
  const { session } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [watchActive, setWatchActive] = useState(false);
  const [checked, setChecked] = useState(false);

  // Check if watch is already active on mount
  useEffect(() => {
    if (!session) return;
    supabase
      .from("profiles_safe" as any)
      .select("gmail_watch_expiry")
      .eq("user_id", session.user.id)
      .maybeSingle()
      .then(({ data }: any) => {
        if (data?.gmail_watch_expiry) {
          const expiry = new Date(data.gmail_watch_expiry);
          setWatchActive(expiry > new Date());
        }
        setChecked(true);
      });
  }, [session]);

  const setupWatch = useCallback(async () => {
    if (!session) {
      setError("You must be signed in");
      return false;
    }

    try {
      setLoading(true);
      setError(null);

      const { data, error: fnError } = await supabase.functions.invoke("gmail-watch", {
        body: { topicName: PUBSUB_TOPIC },
      });

      if (fnError) throw fnError;

      if (data?.error) {
        setError(data.error);
        return false;
      }

      setWatchActive(true);
      return true;
    } catch (err) {
      console.error("Failed to setup Gmail watch:", err);
      setError(err instanceof Error ? err.message : "Failed to setup Gmail watch");
      return false;
    } finally {
      setLoading(false);
    }
  }, [session]);

  return { setupWatch, loading, error, watchActive, checked };
}
