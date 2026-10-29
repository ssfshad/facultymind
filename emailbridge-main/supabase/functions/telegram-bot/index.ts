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

  try {
    const body = await req.json();

    // Handle webhook setup
    if (body?.setup_webhook === true) {
      const TELEGRAM_BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN")!;
      const webhookUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/telegram-bot`;
      const resp = await fetch(
        `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook?url=${encodeURIComponent(webhookUrl)}`
      );
      const result = await resp.json();
      console.log("Webhook setup result:", result);
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const update = body;
    const message = update?.message;
    if (!message?.text || !message?.chat?.id) {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const chatId = String(message.chat.id);
    const text = message.text.trim();
    const TELEGRAM_BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN")!;

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Find user by telegram_chat_id
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("user_id, telegram_chat_id")
      .eq("telegram_chat_id", chatId)
      .maybeSingle();

    // Handle /start
    if (text === "/start") {
      const reply = profile
        ? "✅ Your account is already linked!\n\nType /help to see what I can do."
        : `👋 Welcome to EmailBridge!\n\nYour Chat ID is: ${chatId}\n\nAdd this in your EmailBridge dashboard to get started.`;
      await sendTelegram(TELEGRAM_BOT_TOKEN, chatId, reply);
      return ok();
    }

    if (text === "/help") {
      await sendTelegram(TELEGRAM_BOT_TOKEN, chatId, HELP_TEXT);
      return ok();
    }

    if (!profile) {
      await sendTelegram(
        TELEGRAM_BOT_TOKEN,
        chatId,
        "⚠️ Account not linked. Add your Chat ID in the EmailBridge dashboard first."
      );
      return ok();
    }

    const userId = profile.user_id;

    // Command routing
    if (text.startsWith("/")) {
      const [cmd, ...args] = text.split(" ");
      const arg = args.join(" ").trim();

      switch (cmd.toLowerCase()) {
        case "/unread":
          return await handleUnread(supabaseAdmin, userId, chatId, TELEGRAM_BOT_TOKEN);
        case "/urgent":
          return await handleCategory(supabaseAdmin, userId, "URGENT", chatId, TELEGRAM_BOT_TOKEN);
        case "/important":
          return await handleCategory(supabaseAdmin, userId, "IMPORTANT", chatId, TELEGRAM_BOT_TOKEN);
        case "/digest":
          if (arg) {
            return await handleDigestSettings(supabaseAdmin, userId, arg, chatId, TELEGRAM_BOT_TOKEN);
          }
          return await handleDigest(supabaseAdmin, userId, chatId, TELEGRAM_BOT_TOKEN);
        case "/search":
          if (!arg) {
            await sendTelegram(TELEGRAM_BOT_TOKEN, chatId, "Usage: /search keyword");
            return ok();
          }
          return await handleSearch(supabaseAdmin, userId, arg, chatId, TELEGRAM_BOT_TOKEN);
        case "/read":
          if (!arg) {
            await sendTelegram(TELEGRAM_BOT_TOKEN, chatId, "Usage: /read <number from list>");
            return ok();
          }
          return await handleRead(supabaseAdmin, userId, arg, chatId, TELEGRAM_BOT_TOKEN);
        case "/reply":
          if (!arg) {
            await sendTelegram(TELEGRAM_BOT_TOKEN, chatId, "Usage: /reply <number> <your message>\n\nExample: /reply 1 Thanks, I'll get back to you soon!");
            return ok();
          }
          return await handleReply(supabaseAdmin, profile, userId, arg, chatId, TELEGRAM_BOT_TOKEN);
        case "/send":
          if (!arg) {
            await sendTelegram(TELEGRAM_BOT_TOKEN, chatId, "Usage: /send <email@address> <subject> | <message>\n\nExample: /send john@example.com Meeting tomorrow | Hi John, can we meet tomorrow at 3pm?");
            return ok();
          }
          return await handleSend(supabaseAdmin, userId, arg, chatId, TELEGRAM_BOT_TOKEN);
        default:
          await sendTelegram(TELEGRAM_BOT_TOKEN, chatId, "Unknown command. Use /help for available commands.");
          return ok();
      }
    }

    // Natural language
    return await handleNaturalLanguage(supabaseAdmin, userId, text, chatId, TELEGRAM_BOT_TOKEN);
  } catch (error) {
    console.error("Telegram bot error:", error);
    return ok();
  }
});

// ── Commands ──────────────────────────────────────────

async function handleUnread(
  db: any, userId: string, chatId: string, token: string
) {
  const { data: emails } = await db
    .from("emails")
    .select("id, from_name, from_email, subject, ai_category, received_at")
    .eq("user_id", userId)
    .eq("is_read", false)
    .order("received_at", { ascending: false })
    .limit(10);

  if (!emails?.length) {
    await sendTelegram(token, chatId, "📭 No unread emails!");
    return ok();
  }

  const lines = emails.map((e: any, i: number) => {
    const emoji = CATEGORY_EMOJI[e.ai_category] || "📧";
    const from = e.from_name || e.from_email;
    return `${emoji} ${i + 1}. ${from}\n    ↳ ${e.subject || "(no subject)"}`;
  });

  await sendTelegram(token, chatId, `📬 ${emails.length} Unread Emails\n${"─".repeat(24)}\n\n${lines.join("\n\n")}\n\n💡 Reply with /reply <number> <message>`);
  return ok();
}

async function handleCategory(
  db: any, userId: string, category: string, chatId: string, token: string
) {
  const { data: emails } = await db
    .from("emails")
    .select("id, from_name, from_email, subject, ai_summary, received_at")
    .eq("user_id", userId)
    .eq("ai_category", category)
    .order("received_at", { ascending: false })
    .limit(10);

  if (!emails?.length) {
    await sendTelegram(token, chatId, `No ${category} emails found.`);
    return ok();
  }

  const emoji = CATEGORY_EMOJI[category] || "📧";
  const lines = emails.map((e: any, i: number) => {
    const from = e.from_name || e.from_email;
    const summary = e.ai_summary ? `\n    💬 ${e.ai_summary.slice(0, 100)}` : "";
    return `${i + 1}. ${from}\n    ↳ ${e.subject || "(no subject)"}${summary}`;
  });

  await sendTelegram(token, chatId, `${emoji} ${category} Emails (${emails.length})\n${"─".repeat(24)}\n\n${lines.join("\n\n")}`);
  return ok();
}

async function handleDigest(
  db: any, userId: string, chatId: string, token: string
) {
  const since = new Date();
  since.setHours(since.getHours() - 24);

  const { data: emails } = await db
    .from("emails")
    .select("ai_category, from_name, from_email, subject, ai_summary")
    .eq("user_id", userId)
    .gte("received_at", since.toISOString())
    .order("received_at", { ascending: false });

  if (!emails?.length) {
    await sendTelegram(token, chatId, "📭 No emails in the last 24 hours.");
    return ok();
  }

  const counts: Record<string, number> = {};
  for (const e of emails) {
    const cat = e.ai_category || "UNCATEGORIZED";
    counts[cat] = (counts[cat] || 0) + 1;
  }

  const urgent = emails.filter((e: any) => e.ai_category === "URGENT");
  const important = emails.filter((e: any) => e.ai_category === "IMPORTANT");

  let msg = `📊 Daily Digest (last 24h)\n${"─".repeat(24)}\n\n`;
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

  await sendTelegram(token, chatId, msg);
  return ok();
}

async function handleDigestSettings(
  db: any, userId: string, arg: string, chatId: string, token: string
) {
  const lower = arg.toLowerCase().trim();

  if (lower === "on") {
    await db.from("profiles").update({ digest_enabled: true }).eq("user_id", userId);
    await sendTelegram(token, chatId, "✅ Scheduled digests enabled! You'll receive automatic summaries.\n\nUse /digest every 6h to change frequency.");
    return ok();
  }

  if (lower === "off") {
    await db.from("profiles").update({ digest_enabled: false }).eq("user_id", userId);
    await sendTelegram(token, chatId, "🔕 Scheduled digests disabled.");
    return ok();
  }

  // Handle "every 6h", "every 12h", "every 24h"
  const intervalMatch = lower.match(/^every\s+(\d+)\s*h$/);
  if (intervalMatch) {
    const hours = parseInt(intervalMatch[1]);
    if (![6, 12, 24].includes(hours)) {
      await sendTelegram(token, chatId, "⚠️ Supported intervals: 6h, 12h, or 24h\n\nExample: /digest every 12h");
      return ok();
    }
    await db.from("profiles").update({
      digest_enabled: true,
      digest_interval_hours: hours,
    }).eq("user_id", userId);
    await sendTelegram(token, chatId, `✅ Digest set to every ${hours} hours.`);
    return ok();
  }

  await sendTelegram(token, chatId, "Usage:\n  /digest on — Enable scheduled digests\n  /digest off — Disable\n  /digest every 6h — Set interval (6h/12h/24h)");
  return ok();
}

async function handleSearch(
  db: any, userId: string, query: string, chatId: string, token: string
) {
  // Strict input validation: only allow safe alphanumeric + common email/name chars
  if (!/^[a-zA-Z0-9\s@.\-_]+$/.test(query)) {
    await sendTelegram(token, chatId, "⚠️ Invalid search query. Use only letters, numbers, spaces, and basic punctuation.");
    return ok();
  }

  // Sanitize special ILIKE characters and limit length
  const sanitizedQuery = query.replace(/[%_\\]/g, '\\$&').slice(0, 100);

  const { data: emails } = await db
    .from("emails")
    .select("id, from_name, from_email, subject, ai_category, ai_summary, received_at")
    .eq("user_id", userId)
    .or(`subject.ilike.%${sanitizedQuery}%,from_name.ilike.%${sanitizedQuery}%,from_email.ilike.%${sanitizedQuery}%`)
    .order("received_at", { ascending: false })
    .limit(10);

  if (!emails?.length) {
    await sendTelegram(token, chatId, `🔍 No emails found matching "${query}"`);
    return ok();
  }

  const lines = emails.map((e: any, i: number) => {
    const emoji = CATEGORY_EMOJI[e.ai_category] || "📧";
    const from = e.from_name || e.from_email;
    return `${emoji} ${i + 1}. ${from}\n    ↳ ${e.subject || "(no subject)"}`;
  });

  await sendTelegram(token, chatId, `🔍 Search: "${query}"\n${"─".repeat(24)}\n\n${lines.join("\n\n")}`);
  return ok();
}

async function handleRead(
  db: any, userId: string, emailRef: string, chatId: string, token: string
) {
  const { data: emails } = await db
    .from("emails")
    .select("id, subject")
    .eq("user_id", userId)
    .eq("is_read", false)
    .order("received_at", { ascending: false })
    .limit(20);

  if (!emails?.length) {
    await sendTelegram(token, chatId, "No unread emails to mark.");
    return ok();
  }

  const idx = parseInt(emailRef) - 1;
  if (idx >= 0 && idx < emails.length) {
    await db.from("emails").update({ is_read: true }).eq("id", emails[idx].id);
    await sendTelegram(token, chatId, `✅ Marked as read: ${emails[idx].subject || "(no subject)"}`);
    return ok();
  }

  await sendTelegram(token, chatId, "Invalid number. Use a number from your /unread list.");
  return ok();
}

// ── Reply ─────────────────────────────────────────────

async function handleReply(
  db: any, profile: any, userId: string, arg: string, chatId: string, token: string
) {
  // Parse: first token is the email number, rest is the message
  const spaceIdx = arg.indexOf(" ");
  if (spaceIdx === -1) {
    await sendTelegram(token, chatId, "Usage: /reply <number> <your message>\n\nExample: /reply 1 Thanks, I'll get back to you soon!");
    return ok();
  }

  const numStr = arg.slice(0, spaceIdx);
  const replyText = arg.slice(spaceIdx + 1).trim();
  const idx = parseInt(numStr) - 1;

  if (isNaN(idx) || idx < 0 || !replyText) {
    await sendTelegram(token, chatId, "Usage: /reply <number> <your message>");
    return ok();
  }

  // Fetch recent emails (both read and unread) to match the index
  const { data: emails } = await db
    .from("emails")
    .select("id, from_email, from_name, subject, thread_id, gmail_message_id, message_id_header")
    .eq("user_id", userId)
    .order("received_at", { ascending: false })
    .limit(20);

  if (!emails?.length || idx >= emails.length) {
    await sendTelegram(token, chatId, "Invalid number. Use /unread first to see your emails.");
    return ok();
  }

  const email = emails[idx];

  // Get OAuth tokens from oauth_tokens table
  const { data: oauthTokens } = await db
    .from("oauth_tokens")
    .select("provider_token, provider_refresh_token")
    .eq("user_id", userId)
    .maybeSingle();

  let accessToken = oauthTokens?.provider_token;
  if (!accessToken) {
    await sendTelegram(token, chatId, "⚠️ Gmail not connected. Please reconnect Gmail in the dashboard.");
    return ok();
  }

  // Try to refresh token if needed
  const refreshed = await getValidToken(accessToken, oauthTokens?.provider_refresh_token, db, userId);
  if (refreshed) accessToken = refreshed;

  // Build the reply email using RFC 822 Message-ID for proper threading
  const subject = email.subject?.startsWith("Re:") ? email.subject : `Re: ${email.subject || "(no subject)"}`;
  const messageIdRef = email.message_id_header || `<${email.gmail_message_id}@mail.gmail.com>`;
  const rawEmail = [
    `To: ${email.from_email}`,
    `Subject: ${subject}`,
    `In-Reply-To: ${messageIdRef}`,
    `References: ${messageIdRef}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    "",
    replyText,
  ].join("\r\n");

  // Base64url encode
  const encoded = btoa(unescape(encodeURIComponent(rawEmail)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const sendBody: any = { raw: encoded };
  if (email.thread_id) sendBody.threadId = email.thread_id;

  const sendResp = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(sendBody),
    }
  );

  if (!sendResp.ok) {
    const errText = await sendResp.text();
    console.error("Gmail send error:", sendResp.status, errText);

    if (sendResp.status === 401) {
      await sendTelegram(token, chatId, "⚠️ Gmail session expired. Please reconnect Gmail in the dashboard.");
    } else {
      await sendTelegram(token, chatId, "❌ Failed to send reply. Please try again later.");
    }
    return ok();
  }

  const sendResult = await sendResp.json();
  console.log("Reply sent successfully:", sendResult.id);

  await sendTelegram(token, chatId, `✅ Reply sent to ${email.from_name || email.from_email}\n    ↳ ${subject}`);

  // Mark as read
  await db.from("emails").update({ is_read: true }).eq("id", email.id);

  return ok();
}

// ── Send New Email ───────────────────────────────────

async function handleSend(
  db: any, userId: string, arg: string, chatId: string, token: string
) {
  // Parse: /send email@address subject | body
  const spaceIdx = arg.indexOf(" ");
  if (spaceIdx === -1) {
    await sendTelegram(token, chatId, "Usage: /send <email@address> <subject> | <message>\n\nExample: /send john@example.com Meeting tomorrow | Hi John, can we meet tomorrow at 3pm?");
    return ok();
  }

  const toEmail = arg.slice(0, spaceIdx).trim();
  const rest = arg.slice(spaceIdx + 1).trim();

  // Basic email validation
  if (!toEmail.includes("@") || !toEmail.includes(".")) {
    await sendTelegram(token, chatId, "❌ Invalid email address. Please provide a valid email.");
    return ok();
  }

  let subject: string;
  let body: string;

  const pipeIdx = rest.indexOf("|");
  if (pipeIdx !== -1) {
    subject = rest.slice(0, pipeIdx).trim();
    body = rest.slice(pipeIdx + 1).trim();
  } else {
    subject = rest;
    body = rest;
  }

  if (!subject || !body) {
    await sendTelegram(token, chatId, "Usage: /send <email@address> <subject> | <message>");
    return ok();
  }

  // Get OAuth tokens
  const { data: oauthTokens } = await db
    .from("oauth_tokens")
    .select("provider_token, provider_refresh_token")
    .eq("user_id", userId)
    .maybeSingle();

  let accessToken = oauthTokens?.provider_token;
  if (!accessToken) {
    await sendTelegram(token, chatId, "⚠️ Gmail not connected. Please reconnect Gmail in the dashboard.");
    return ok();
  }

  const refreshed = await getValidToken(accessToken, oauthTokens?.provider_refresh_token, db, userId);
  if (refreshed) accessToken = refreshed;

  // Build RFC 822 email
  const rawEmail = [
    `To: ${toEmail}`,
    `Subject: ${subject}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    "",
    body,
  ].join("\r\n");

  const encoded = btoa(unescape(encodeURIComponent(rawEmail)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const sendResp = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw: encoded }),
    }
  );

  if (!sendResp.ok) {
    const errText = await sendResp.text();
    console.error("Gmail send error:", sendResp.status, errText);
    if (sendResp.status === 401) {
      await sendTelegram(token, chatId, "⚠️ Gmail session expired. Please reconnect Gmail in the dashboard.");
    } else {
      await sendTelegram(token, chatId, "❌ Failed to send email. Please try again later.");
    }
    return ok();
  }

  const sendResult = await sendResp.json();
  console.log("New email sent successfully:", sendResult.id);

  await sendTelegram(token, chatId, `✅ Email sent to ${toEmail}\n    ↳ Subject: ${subject}`);
  return ok();
}

async function getValidToken(
  currentToken: string, refreshToken: string | null, db: any, userId: string
): Promise<string | null> {
  // Test current token
  const testResp = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/profile",
    { headers: { Authorization: `Bearer ${currentToken}` } }
  );

  if (testResp.ok) return currentToken;

  // Try refresh
  if (!refreshToken) return null;

  const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");
  if (!clientId || !clientSecret) return null;

  const refreshResp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });

  if (!refreshResp.ok) return null;

  const data = await refreshResp.json();
  if (data.access_token) {
    await db
      .from("oauth_tokens")
      .update({ provider_token: data.access_token })
      .eq("user_id", userId);
    return data.access_token;
  }

  return null;
}

// ── Natural Language ──────────────────────────────────

async function handleNaturalLanguage(
  db: any, userId: string, userMessage: string, chatId: string, token: string
) {
  const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
  if (!LOVABLE_API_KEY) {
    await sendTelegram(token, chatId, "AI is not configured. Use /help for commands.");
    return ok();
  }

  const { data: recentEmails } = await db
    .from("emails")
    .select("from_name, from_email, subject, ai_category, ai_summary, is_read, received_at")
    .eq("user_id", userId)
    .order("received_at", { ascending: false })
    .limit(30);

  const emailContext = (recentEmails || []).map((e: any, i: number) => {
    const from = e.from_name || e.from_email;
    const read = e.is_read ? "read" : "unread";
    const cat = e.ai_category || "uncategorized";
    const date = e.received_at ? new Date(e.received_at).toLocaleString() : "unknown";
    return `${i + 1}. [${cat}][${read}] From: ${from} | Subject: ${e.subject || "(no subject)"} | ${date}${e.ai_summary ? ` | Summary: ${e.ai_summary}` : ""}`;
  }).join("\n");

  const systemPrompt = `You are EmailBridge, a Telegram assistant that helps a freelancer manage their Gmail inbox.
You have access to their recent emails listed below. Answer their questions concisely.
You can DIRECTLY perform actions for the user. When the user asks you to do something, output a JSON action block so the system executes it automatically.
IMPORTANT: Do NOT use any Markdown formatting (no asterisks, underscores, backticks). Use plain text only. Use emojis for visual clarity.

When the user asks to send an email, reply to an email, mark as read, or search, output ONLY a JSON block in this exact format (no other text):
{"action":"send","to":"email@example.com","subject":"Subject here","body":"Email body here"}
{"action":"reply","number":1,"message":"Reply text here"}
{"action":"read","number":2}
{"action":"search","query":"search term"}
{"action":"unread"}
{"action":"digest"}

If the user is NOT asking for an action (just asking a question), respond with normal plain text (no JSON).

Recent emails:
${emailContext || "No emails found."}`;

  const aiResponse = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${LOVABLE_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "google/gemini-3-flash-preview",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userMessage },
      ],
      temperature: 0.1,
      max_tokens: 500,
    }),
  });

  if (!aiResponse.ok) {
    const errText = await aiResponse.text();
    console.error("AI error:", aiResponse.status, errText);
    await sendTelegram(token, chatId, "Sorry, I couldn't process that. Try using /help for commands.");
    return ok();
  }

  const aiData = await aiResponse.json();
  const reply = aiData.choices?.[0]?.message?.content || "";

  // Try to parse as JSON action
  try {
    const trimmed = reply.trim();
    // Extract JSON if wrapped in other text
    const jsonMatch = trimmed.match(/\{[\s\S]*"action"\s*:\s*"[^"]+[\s\S]*\}/);
    if (jsonMatch) {
      const action = JSON.parse(jsonMatch[0]);

      switch (action.action) {
        case "send":
          if (action.to && action.subject && action.body) {
            await sendTelegram(token, chatId, `📤 Sending email to ${action.to}...`);
            const sendArg = `${action.to} ${action.subject} | ${action.body}`;
            return await handleSend(db, userId, sendArg, chatId, token);
          }
          break;
        case "reply":
          if (action.number && action.message) {
            await sendTelegram(token, chatId, `💬 Replying to email #${action.number}...`);
            const replyArg = `${action.number} ${action.message}`;
            return await handleReply(db, { user_id: userId }, userId, replyArg, chatId, token);
          }
          break;
        case "read":
          if (action.number) {
            return await handleRead(db, userId, String(action.number), chatId, token);
          }
          break;
        case "search":
          if (action.query) {
            return await handleSearch(db, userId, action.query, chatId, token);
          }
          break;
        case "unread":
          return await handleUnread(db, userId, chatId, token);
        case "digest":
          return await handleDigest(db, userId, chatId, token);
      }
    }
  } catch (_) {
    // Not JSON, treat as normal text reply
  }

  // Normal text response
  await sendTelegram(token, chatId, reply || "I couldn't understand that. Try /help.");
  return ok();
}

// ── Helpers ───────────────────────────────────────────

const CATEGORY_EMOJI: Record<string, string> = {
  URGENT: "🔴",
  IMPORTANT: "🟡",
  FYI: "🔵",
  NOISE: "⚪",
};

const HELP_TEXT = `🤖 EmailBridge Bot
${"─".repeat(24)}

📋 Commands:
  /unread        Unread emails
  /urgent        Urgent emails
  /important     Important emails
  /search word   Search emails
  /digest        24-hour summary
  /digest on     Enable scheduled digests
  /digest off    Disable scheduled digests
  /digest every 6h  Set interval (6h/12h/24h)
  /read 2        Mark #2 as read
  /reply 1 msg   Reply to email #1
  /send to subj | body  Send new email
  /help          This message

💬 Or just chat naturally:
  "Any urgent emails from John?"
  "Send an email to john@example.com asking about the tour"
  "Summarize my unread emails"`;

async function sendTelegram(botToken: string, chatId: string, text: string) {
  const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  const respBody = await resp.text();
  if (!resp.ok) {
    console.error("Telegram send error:", respBody);
  }
}

function ok() {
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
