

# Smarter Notifications and Scheduled Digests

## What's Changing

Right now, Telegram notifications are passive -- they tell you "new email from X about Y" and that's it. We're upgrading them in two ways:

1. **Actionable notifications** -- When an important email arrives, the bot will say something like: *"John from Acme asked you to send the invoice by Friday. Want me to draft a reply? Just type: /reply 1 Sure, I'll send it today."* The AI will suggest a quick response you can use or edit.

2. **Scheduled digests** -- You'll be able to set a recurring time (e.g., every morning at 9am, or every 6 hours) and the bot will automatically send you a summary of what's new -- no need to type /digest manually.

---

## Technical Details

### 1. Smarter Notification Messages

**File:** `supabase/functions/telegram-notify/index.ts`

- After fetching the email, call the AI (Lovable AI Gateway) with the email context and ask it to generate:
  - A natural-language description of what the sender wants (e.g., "Alice wants the project files by Thursday")
  - A suggested short reply the user could send
- Format the notification like:
  ```
  🔴 URGENT
  ────────────────────────
  From: Alice (alice@client.com)
  Subject: Project files needed

  💬 Alice is asking you to send the project deliverables by Thursday EOD.

  💡 Suggested reply: "Hi Alice, I'll have them ready by Thursday morning."
  
  ↳ To reply, type: /reply 1 <your message>
  ```
- The AI call reuses the same Lovable AI Gateway already used in `ai-categorize` -- no new API keys needed.
- Also fetch the user's current unread email position so the `/reply <number>` hint is accurate.

### 2. Digest Scheduling Preferences

**Database migration -- new columns on `profiles`:**

| Column | Type | Default | Purpose |
|--------|------|---------|---------|
| `digest_enabled` | boolean | false | Whether auto-digest is on |
| `digest_interval_hours` | integer | 24 | How often (e.g., 6, 12, 24) |
| `digest_hour_utc` | integer | 9 | Preferred hour (UTC) for daily digests |
| `last_digest_sent_at` | timestamptz | null | Tracks when the last digest was sent |

### 3. Scheduled Digest Edge Function

**New file:** `supabase/functions/scheduled-digest/index.ts`

- This function is designed to be called periodically (e.g., every hour by an external cron service, or via `pg_cron`).
- On each run, it queries all profiles where:
  - `digest_enabled = true`
  - `telegram_chat_id` is set
  - Enough time has passed since `last_digest_sent_at` based on `digest_interval_hours`
- For each qualifying user, it fetches their emails since the last digest, builds a summary (same format as the existing `/digest` command), sends it via Telegram, and updates `last_digest_sent_at`.
- Uses `pg_cron` (Supabase extension) to schedule an hourly trigger that invokes this function.

### 4. Dashboard UI for Digest Settings

**File:** `src/components/dashboard/TelegramSetup.tsx` (extend existing)

- When Telegram is already linked, show a new "Scheduled Digest" toggle below the linked badge
- Options: Enable/disable, frequency dropdown (Every 6h / 12h / 24h), preferred time picker
- Saves to the `profiles` table via the existing Supabase client

### 5. New Telegram Commands

**File:** `supabase/functions/telegram-bot/index.ts`

- `/digest on` / `/digest off` -- Toggle scheduled digests from Telegram
- `/digest every 6h` -- Set interval from chat
- Update `/help` text to include these new options

---

## Summary of Files

| File | Action |
|------|--------|
| `supabase/functions/telegram-notify/index.ts` | Enhance with AI-suggested replies |
| `supabase/functions/telegram-bot/index.ts` | Add `/digest on/off/every` subcommands |
| `supabase/functions/scheduled-digest/index.ts` | New -- periodic digest runner |
| `src/components/dashboard/TelegramSetup.tsx` | Add digest scheduling UI |
| `src/hooks/useProfile.ts` | Extend to read/write digest preferences |
| Database migration | Add digest preference columns to `profiles` |
| `pg_cron` job | Schedule hourly invocation of `scheduled-digest` |

