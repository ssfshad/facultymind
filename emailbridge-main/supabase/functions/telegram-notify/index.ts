import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Validate service role key — this function is internal-only
  const authHeader = req.headers.get("Authorization") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  if (authHeader !== `Bearer ${serviceRoleKey}`) {
    return new Response(
      JSON.stringify({ error: "Unauthorized" }),
      { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  try {
    const { emailId, userId } = await req.json();

    if (!emailId || !userId) {
      return new Response(
        JSON.stringify({ error: "emailId and userId are required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const TELEGRAM_BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN");
    if (!TELEGRAM_BOT_TOKEN) {
      throw new Error("TELEGRAM_BOT_TOKEN is not configured");
    }

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Get user's telegram chat ID
    const { data: profile, error: profileError } = await supabaseAdmin
      .from("profiles")
      .select("telegram_chat_id")
      .eq("user_id", userId)
      .maybeSingle();

    if (profileError) throw profileError;
    if (!profile?.telegram_chat_id) {
      console.log(`No telegram_chat_id for user ${userId}`);
      return new Response(
        JSON.stringify({ ok: true, skipped: "no telegram chat id" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Get email details
    const { data: email, error: emailError } = await supabaseAdmin
      .from("emails")
      .select("subject, from_name, from_email, ai_category, ai_summary, body, snippet")
      .eq("id", emailId)
      .maybeSingle();

    if (emailError) throw emailError;
    if (!email) {
      return new Response(
        JSON.stringify({ error: "Email not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Get the user's unread email position for /reply hint
    const { data: unreadEmails } = await supabaseAdmin
      .from("emails")
      .select("id")
      .eq("user_id", userId)
      .eq("is_read", false)
      .order("received_at", { ascending: false })
      .limit(20);

    const emailPosition = (unreadEmails || []).findIndex((e: any) => e.id === emailId) + 1;
    const replyHint = emailPosition > 0
      ? `\n\n↳ To reply, type: /reply ${emailPosition} <your message>`
      : "";

    // Generate AI-suggested reply for URGENT/IMPORTANT emails
    let suggestedReply = "";
    if (email.ai_category === "URGENT" || email.ai_category === "IMPORTANT") {
      suggestedReply = await generateSuggestedReply(email);
    }

    // Build Telegram message
    const categoryEmoji: Record<string, string> = {
      URGENT: "🔴",
      IMPORTANT: "🟡",
      FYI: "🔵",
      NOISE: "⚪",
    };

    const emoji = categoryEmoji[email.ai_category || "FYI"] || "📧";
    const from = email.from_name || email.from_email;
    const messageParts = [
      `${emoji} ${email.ai_category || "NEW"}`,
      `${"─".repeat(24)}`,
      `From: ${from}`,
      `Subject: ${email.subject || "(no subject)"}`,
      "",
      email.ai_summary ? `💬 ${email.ai_summary}` : "",
    ];

    if (suggestedReply) {
      messageParts.push("");
      messageParts.push(`💡 Suggested reply: "${suggestedReply}"`);
    }

    if (replyHint) {
      messageParts.push(replyHint);
    }

    const message = messageParts.filter(Boolean).join("\n");

    // Send via Telegram Bot API
    const telegramUrl = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
    const tgResponse = await fetch(telegramUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: profile.telegram_chat_id,
        text: message,
      }),
    });

    const tgResult = await tgResponse.json();

    if (!tgResponse.ok) {
      console.error("Telegram API error:", tgResult);
      throw new Error(`Telegram API error: ${tgResult.description || tgResponse.status}`);
    }

    console.log(`Telegram notification sent for email ${emailId} to chat ${profile.telegram_chat_id}`);

    return new Response(
      JSON.stringify({ ok: true, sent: true }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Telegram notify error:", error);
    return new Response(
      JSON.stringify({ error: "An internal error occurred. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

async function generateSuggestedReply(email: {
  subject: string | null;
  from_name: string | null;
  from_email: string;
  ai_summary: string | null;
  body: string | null;
  snippet: string | null;
}): Promise<string> {
  const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
  if (!LOVABLE_API_KEY) return "";

  try {
    const bodyPreview = email.body ? email.body.slice(0, 1500) : (email.snippet || "");
    const context = [
      `From: ${email.from_name || ""} <${email.from_email}>`,
      `Subject: ${email.subject || "(no subject)"}`,
      email.ai_summary ? `Summary: ${email.ai_summary}` : "",
      bodyPreview ? `Body:\n${bodyPreview}` : "",
    ].filter(Boolean).join("\n");

    const aiResponse = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash-lite",
        messages: [
          {
            role: "system",
            content: `You are a concise email reply assistant. Given an email, suggest a brief, professional reply the recipient could send back (1-2 sentences max). Output ONLY the reply text, nothing else. No greetings prefix unless natural. Keep it actionable and direct.`,
          },
          { role: "user", content: context },
        ],
        temperature: 0.3,
        max_tokens: 100,
      }),
    });

    if (!aiResponse.ok) {
      console.error("AI reply suggestion failed:", aiResponse.status);
      return "";
    }

    const aiData = await aiResponse.json();
    const reply = aiData.choices?.[0]?.message?.content?.trim() || "";
    // Strip quotes if the AI wraps it
    return reply.replace(/^["']|["']$/g, "");
  } catch (err) {
    console.error("Error generating suggested reply:", err);
    return "";
  }
}
