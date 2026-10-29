import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const CATEGORY_EMOJI: Record<string, string> = {
  URGENT: "🔴",
  IMPORTANT: "🟡",
  FYI: "🔵",
  NOISE: "⚪",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Only allow service role or anon key (for cron)
  const authHeader = req.headers.get("Authorization") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

  if (authHeader !== `Bearer ${serviceRoleKey}` && authHeader !== `Bearer ${anonKey}`) {
    return new Response(
      JSON.stringify({ error: "Unauthorized" }),
      { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  try {
    const TELEGRAM_BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN");
    if (!TELEGRAM_BOT_TOKEN) {
      throw new Error("TELEGRAM_BOT_TOKEN is not configured");
    }

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      serviceRoleKey
    );

    const now = new Date();
    const currentHourUtc = now.getUTCHours();

    // Find all users who need a digest right now
    const { data: profiles, error: profilesError } = await supabaseAdmin
      .from("profiles")
      .select("user_id, telegram_chat_id, digest_interval_hours, digest_hour_utc, last_digest_sent_at")
      .eq("digest_enabled", true)
      .not("telegram_chat_id", "is", null);

    if (profilesError) throw profilesError;
    if (!profiles?.length) {
      console.log("No users with digest enabled");
      return new Response(
        JSON.stringify({ ok: true, processed: 0 }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let processed = 0;

    for (const profile of profiles) {
      try {
        // Check if it's the right time for this user
        if (!shouldSendDigest(profile, now, currentHourUtc)) continue;

        // Determine the time window
        const sinceDate = profile.last_digest_sent_at
          ? new Date(profile.last_digest_sent_at)
          : new Date(now.getTime() - profile.digest_interval_hours * 60 * 60 * 1000);

        // Fetch emails since last digest
        const { data: emails } = await supabaseAdmin
          .from("emails")
          .select("ai_category, from_name, from_email, subject, ai_summary")
          .eq("user_id", profile.user_id)
          .gte("received_at", sinceDate.toISOString())
          .order("received_at", { ascending: false });

        if (!emails?.length) {
          // Update last_digest_sent_at even if no emails, to avoid re-triggering
          await supabaseAdmin
            .from("profiles")
            .update({ last_digest_sent_at: now.toISOString() })
            .eq("user_id", profile.user_id);
          continue;
        }

        // Build digest message
        const message = buildDigestMessage(emails, profile.digest_interval_hours);

        // Send via Telegram
        await sendTelegram(TELEGRAM_BOT_TOKEN, profile.telegram_chat_id!, message);

        // Update last_digest_sent_at
        await supabaseAdmin
          .from("profiles")
          .update({ last_digest_sent_at: now.toISOString() })
          .eq("user_id", profile.user_id);

        processed++;
        console.log(`Digest sent to user ${profile.user_id}`);
      } catch (userError) {
        console.error(`Failed to send digest for user ${profile.user_id}:`, userError);
      }
    }

    console.log(`Scheduled digest complete: ${processed}/${profiles.length} users processed`);

    return new Response(
      JSON.stringify({ ok: true, processed }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Scheduled digest error:", error);
    return new Response(
      JSON.stringify({ error: "An internal error occurred. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

function shouldSendDigest(
  profile: {
    digest_interval_hours: number;
    digest_hour_utc: number;
    last_digest_sent_at: string | null;
  },
  now: Date,
  currentHourUtc: number
): boolean {
  const { digest_interval_hours, digest_hour_utc, last_digest_sent_at } = profile;

  // For daily digests (24h), only send at the preferred hour
  if (digest_interval_hours >= 24) {
    if (currentHourUtc !== digest_hour_utc) return false;
  }

  // Check enough time has passed since last digest
  if (last_digest_sent_at) {
    const lastSent = new Date(last_digest_sent_at);
    const hoursSince = (now.getTime() - lastSent.getTime()) / (1000 * 60 * 60);
    // Allow a 30-minute buffer to avoid skipping due to timing
    if (hoursSince < digest_interval_hours - 0.5) return false;
  }

  return true;
}

function buildDigestMessage(emails: any[], intervalHours: number): string {
  const counts: Record<string, number> = {};
  for (const e of emails) {
    const cat = e.ai_category || "UNCATEGORIZED";
    counts[cat] = (counts[cat] || 0) + 1;
  }

  const urgent = emails.filter((e: any) => e.ai_category === "URGENT");
  const important = emails.filter((e: any) => e.ai_category === "IMPORTANT");

  const periodLabel = intervalHours >= 24 ? "Daily" : `${intervalHours}h`;

  let msg = `📊 ${periodLabel} Digest\n${"─".repeat(24)}\n\n`;
  msg += `📩 Total: ${emails.length} emails\n`;
  for (const [cat, count] of Object.entries(counts)) {
    msg += `${CATEGORY_EMOJI[cat] || "📧"} ${cat}: ${count}\n`;
  }

  if (urgent.length) {
    msg += `\n🔴 Urgent\n`;
    for (const e of urgent.slice(0, 5)) {
      msg += `  • ${e.from_name || e.from_email}\n    ↳ ${e.subject || "(no subject)"}\n`;
      if (e.ai_summary) msg += `    💬 ${e.ai_summary.slice(0, 80)}\n`;
    }
  }

  if (important.length) {
    msg += `\n🟡 Important\n`;
    for (const e of important.slice(0, 5)) {
      msg += `  • ${e.from_name || e.from_email}\n    ↳ ${e.subject || "(no subject)"}\n`;
    }
  }

  msg += `\n💡 Use /digest for a full summary anytime.`;
  return msg;
}

async function sendTelegram(botToken: string, chatId: string, text: string) {
  const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  if (!resp.ok) {
    const errBody = await resp.text();
    console.error("Telegram send error:", errBody);
    throw new Error(`Telegram send failed: ${resp.status}`);
  }
}
