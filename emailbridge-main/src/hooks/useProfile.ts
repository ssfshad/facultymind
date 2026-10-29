import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

interface DigestPreferences {
  digest_enabled: boolean;
  digest_interval_hours: number;
  digest_hour_utc: number;
}

export function useProfile() {
  const { user } = useAuth();
  const [telegramChatId, setTelegramChatId] = useState<string | null>(null);
  const [digestPrefs, setDigestPrefs] = useState<DigestPreferences>({
    digest_enabled: false,
    digest_interval_hours: 24,
    digest_hour_utc: 9,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user) return;
    supabase
      .from("profiles_safe" as any)
      .select("telegram_chat_id, digest_enabled, digest_interval_hours, digest_hour_utc")
      .eq("user_id", user.id)
      .maybeSingle()
      .then(({ data }: any) => {
        setTelegramChatId(data?.telegram_chat_id || null);
        setDigestPrefs({
          digest_enabled: data?.digest_enabled ?? false,
          digest_interval_hours: data?.digest_interval_hours ?? 24,
          digest_hour_utc: data?.digest_hour_utc ?? 9,
        });
        setLoading(false);
      });
  }, [user]);

  const saveTelegramChatId = useCallback(
    async (chatId: string) => {
      if (!user) return false;
      setSaving(true);
      const { error } = await supabase
        .from("profiles")
        .update({ telegram_chat_id: chatId.trim() || null })
        .eq("user_id", user.id);
      setSaving(false);
      if (!error) {
        setTelegramChatId(chatId.trim() || null);
        return true;
      }
      console.error("Failed to save Telegram chat ID:", error);
      return false;
    },
    [user]
  );

  const saveDigestPrefs = useCallback(
    async (prefs: Partial<DigestPreferences>) => {
      if (!user) return false;
      setSaving(true);
      const updated = { ...digestPrefs, ...prefs };
      const { error } = await (supabase
        .from("profiles") as any)
        .update({
          digest_enabled: updated.digest_enabled,
          digest_interval_hours: updated.digest_interval_hours,
          digest_hour_utc: updated.digest_hour_utc,
        })
        .eq("user_id", user.id);
      setSaving(false);
      if (!error) {
        setDigestPrefs(updated);
        return true;
      }
      console.error("Failed to save digest preferences:", error);
      return false;
    },
    [user, digestPrefs]
  );

  return { telegramChatId, digestPrefs, loading, saving, saveTelegramChatId, saveDigestPrefs };
}
