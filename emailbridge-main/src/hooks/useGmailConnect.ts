import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export function useGmailConnect() {
  const { session } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null); // null = still checking
  const autoRedirectAttempted = useRef(false);

  // Check if already connected on mount via the safe view
  useEffect(() => {
    if (!session) return;
    supabase
      .from("profiles_safe" as any)
      .select("has_gmail_token")
      .eq("user_id", session.user.id)
      .maybeSingle()
      .then(({ data }: any) => {
        setConnected(!!data?.has_gmail_token);
      });
  }, [session]);

  const connectGmail = useCallback(async () => {
    if (!session) {
      setError("You must be signed in");
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const redirectUri = `${window.location.origin}/gmail-callback`;
      const { data, error: fnError } = await supabase.functions.invoke(
        "gmail-auth-url",
        { body: { redirectUri } }
      );

      if (fnError) throw fnError;
      if (data?.error) {
        setError(data.error);
        return;
      }

      if (data?.url) {
        window.location.href = data.url;
      }
    } catch (err) {
      console.error("Failed to get Gmail auth URL:", err);
      setError(err instanceof Error ? err.message : "Failed to connect Gmail");
    } finally {
      setLoading(false);
    }
  }, [session]);

  // Auto-redirect to Gmail connect if not connected (one-time)
  useEffect(() => {
    if (connected === false && !autoRedirectAttempted.current && session) {
      // Only auto-redirect if we're on the dashboard (not on callback page)
      if (window.location.pathname === "/dashboard") {
        autoRedirectAttempted.current = true;
        connectGmail();
      }
    }
  }, [connected, session, connectGmail]);

  const exchangeCode = useCallback(
    async (code: string) => {
      if (!session) {
        setError("You must be signed in");
        return false;
      }

      try {
        setLoading(true);
        setError(null);

        const redirectUri = `${window.location.origin}/gmail-callback`;
        const { data, error: fnError } = await supabase.functions.invoke(
          "gmail-token-exchange",
          { body: { code, redirectUri } }
        );

        if (fnError) throw fnError;
        if (data?.error) {
          setError(data.error);
          return false;
        }

        setConnected(true);
        return true;
      } catch (err) {
        console.error("Gmail connect failed:", err);
        setError(
          err instanceof Error ? err.message : "Failed to connect Gmail"
        );
        return false;
      } finally {
        setLoading(false);
      }
    },
    [session]
  );

  return { connectGmail, exchangeCode, loading, error, connected: connected === true };
}
