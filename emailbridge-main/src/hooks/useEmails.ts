import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export interface Email {
  id: string;
  gmail_message_id: string;
  thread_id: string | null;
  from_email: string;
  from_name: string | null;
  subject: string | null;
  snippet: string | null;
  body: string | null;
  labels: string[];
  is_read: boolean;
  received_at: string | null;
  created_at: string;
  ai_category: string | null;
  ai_summary: string | null;
  ai_processed_at: string | null;
}

export function useEmails() {
  const { user } = useAuth();
  const [emails, setEmails] = useState<Email[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchEmails = useCallback(async () => {
    if (!user) {
      setEmails([]);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const { data, error: fetchError } = await supabase
        .from("emails")
        .select("*")
        .eq("user_id", user.id)
        .order("received_at", { ascending: false })
        .limit(50);

      if (fetchError) throw fetchError;
      // Normalize is_read from nullable boolean to boolean
      setEmails(
        (data || []).map((e) => ({
          ...e,
          is_read: e.is_read ?? false,
          labels: e.labels ?? [],
        }))
      );
      setError(null);
    } catch (err) {
      console.error("Failed to fetch emails:", err);
      setError(err instanceof Error ? err.message : "Failed to fetch emails");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchEmails();
  }, [fetchEmails]);

  // Subscribe to realtime changes (including AI updates)
  useEffect(() => {
    if (!user) return;

    const channel = supabase
      .channel("emails-realtime")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "emails",
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          fetchEmails();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user, fetchEmails]);

  return { emails, loading, error, refetch: fetchEmails };
}
