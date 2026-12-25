# Cloud and local AI, measured on the same tasks

Written by `npm run compare` (eval/compare.js); raw numbers in `eval/comparison.json`. Plain-language summary: `docs/AI-COMPARISON.md`.

Every task uses the synthetic evaluation data only (no student appears in any of it). Claude is reached the way the app reaches it by default: through the model router (which removes student identifiers before anything leaves the computer) and the signed-in `claude` command-line tool. The local model is reached through Ollama, as the app does. Times are seconds per item, items sent one after another (as the app sends them); p90 = 90th percentile. A cell that was not run on this machine says so.

**The local column is not measured yet: run `npm run compare` on a PC with Ollama running.** `npm run compare -- --only local` measures only that half and keeps the Claude numbers.

**How the app uses these numbers**

- Since AI-ROUTE (25 Dec 2026): when the chosen provider is a cloud model and the PC is online, the Bloom's questions the rules rate medium or low go to that provider in one request (one time limit for the whole pass: 12 s up to a dozen questions, at most 25 s for a long paper), through the model router's privacy guard. Otherwise, or when that fails, the app behaves as before: medium answers stay with the rules, low ones go to the local model when it runs, else the rules stand.
- Why: the dev split could not decide (the rules were tuned on it: 58/58); the held-out test split could (rules alone 17/23, with Claude 23/23).
- The Claude figures below were measured one question per call; the app now sends a paper's unsure questions in one request with the same prompt. That batched form was measured separately (`node eval/tools/bloom-batched.js`, 25 Dec 2026, three calls): dev 56/58 (rules alone 58/58), held-out test 23/23 (rules alone 17/23); 30 questions in 13.2 s, 28 in 11.0 s, 23 in 13.0 s. The same accuracy as one question per call.
- Syllabus Doctor now reads the outcomes by rules first and asks a model only when the rules find none (rules and Claude were equal on the 28 dev profiles, 141/142), so a new run of the syllabus task makes no model call. The Claude syllabus figures below were measured when the model was asked first.

| Task | Rules alone (no model) | Claude (signed-in login) | Local model (Ollama) |
|---|---|---|---|
| Bloom's level: questions the rules are not sure of (medium and low confidence) | dev **100.0%** (58/58)<br>held-out test 17/23 (73.9%) | dev **96.6%** (56/58)<br>held-out test 23/23 (100.0%)<br>per item median 2.4 s, p90 3.8 s<br>22.6 items/min | not measured on this machine (run `npm run compare` on a PC with Ollama running) |
| Syllabus Doctor: reading outcomes and weeks from a course profile (dev split, 28 invented profiles) | **99.3%** (141/142 outcomes) | **99.3%** (141/142 outcomes)<br>per profile median 3.2 s, p90 6.0 s<br>16 profiles/min | not measured on this machine (run `npm run compare` on a PC with Ollama running) |
| Intent of a typed command the rules leave open (dev split) | **13.9%** (5/36) | **100.0%** (34/34)<br>per item median 2.5 s, p90 3.5 s<br>22.1 items/min | not measured on this machine (run `npm run compare` on a PC with Ollama running) |
| Plain answers to ten short general questions (time only) | n/a (needs a model) | n = 10<br>first text median 1.6 s, p90 2.2 s<br>whole answer median 4.4 s, p90 5.6 s<br>14.3 items/min | not measured on this machine (run `npm run compare` on a PC with Ollama running) |
| Weak-CLO explanation (why a CLO is weak, what to change): local only by design | n/a (with no local model the app writes a plain explanation by code) | not sent to a cloud model (by design) | not measured on this machine (run `npm run compare` on a PC with Ollama running) |

Where measured on

- Rules alone (no model): razi-aopl (13th Gen Intel(R) Core(TM) i5-1334U, 12 threads, 16 GB RAM), 2026-12-25 11:58 UTC, commit be65658 (+ uncommitted changes)
- Claude (signed-in login): razi-aopl (13th Gen Intel(R) Core(TM) i5-1334U, 12 threads, 16 GB RAM), 2026-12-25 11:58 UTC, commit be65658 (+ uncommitted changes), model claude-opus-5-5, 151 model calls
- Local model (Ollama): not measured yet

## Details

### Bloom's level: questions the rules are not sure of (medium and low confidence)

Each question the rule engine answers with medium or low confidence is sent to the model with the app's own one-question request (blooms-engine leanRequest, answer read by parseChunkAnswers). "Rules + model" keeps the rules' answer when the model gives none, as the app does. Ambiguous questions (two defensible levels) are left out, as in the eval. Since BUG-BL9 (2026-11-28) the app itself sends only the low-confidence questions to a model and keeps the rules' medium answers; both views are below.

**Rules alone (no model)**: dev **100.0%** (58/58); held-out test 17/23 (73.9%)
- dev: 58/58 right (these questions were used to tune the rules); held-out test: 17/23.
- Whole split for context (high-confidence questions included): dev 103/104, test 35/41.
- Low-confidence questions (the only ones the app sends to a model today): dev 0, test 1.

**Claude (signed-in login)**: dev **96.6%** (56/58); held-out test 23/23 (100.0%); per item median 2.4 s, p90 3.8 s; 22.6 items/min
- dev: rules alone 58/58, rules + model 56/58; the model answered 58/58 and changed 2 rule answers (2 right to wrong, 0 wrong to right).
- held-out test (counts only): rules alone 17/23, rules + model 23/23; 0 right to wrong, 6 wrong to right.
- Low-confidence questions only (what the app sends today): dev 0/0 (rules 0), test 1/1 (rules 0).
- Whole split for context: dev rules 103/104 vs rules + model 101/104; test rules 35/41 vs rules + model 41/41.
- Unreadable answers (rules kept): 0.

Failures (dev split only; 2):
- b004 expected C2, got C4 (model said C4; rules said C2/medium): In a large-scale Flutter application handling sensitive user information, determine the es
- b087 expected C4, got C5 (model said C5; rules said C4/medium): Categorize the given set of requirements into functional and non-functional requirements a
_Measured: razi-aopl (13th Gen Intel(R) Core(TM) i5-1334U, 12 threads, 16 GB RAM), 2026-12-25 11:58 UTC, commit be65658 (+ uncommitted changes), model claude-opus-5-5, 81 model calls._

**Local model (Ollama)**: not measured on this machine (run `npm run compare` on a PC with Ollama running)


### Syllabus Doctor: reading outcomes and weeks from a course profile (dev split, 28 invented profiles)

The whole profile text goes through the app's upload path (syllabus-mapper analyzeSyllabusText). On that path the model is asked for the course outcomes (one call per profile); the weeks are read by rules, and the model is asked for them only when the rules find none (0 of these profiles). An outcome counts as right when its number and its wording match the profile's own (case and punctuation ignored). The Syllabus Doctor gap precision and recall that follow from each reading are given too. Test-split profiles are not sent, to stay within the call budget.

**Rules alone (no model)**: **99.3%** (141/142 outcomes)
- 28 profiles, 142 outcomes; outcome lists exactly right in 27/28 profiles.
- Outcomes read by rules in every profile (no model).
- Weeks: read by text-regex; week count exact in 28/28.
- Syllabus Doctor gaps after this reading: precision 97.1% (33/34), recall 82.5% (33/40).

Failures (dev split only; 1):
- sp15: 4/5 outcomes right, 0 extra

**Claude (signed-in login)**: **99.3%** (141/142 outcomes); per profile median 3.2 s, p90 6.0 s; 16 profiles/min
- 28 profiles, 142 outcomes; outcome lists exactly right in 27/28 profiles.
- Outcomes read by the model in 28/28 profiles (in the rest the model gave nothing usable and the rules read them, as in the app).
- Weeks: read by text-regex; week count exact in 28/28.
- Syllabus Doctor gaps after this reading: precision 97.1% (33/34), recall 82.5% (33/40).

Failures (dev split only; 1):
- sp15: 4/5 outcomes right, 0 extra
_Measured: razi-aopl (13th Gen Intel(R) Core(TM) i5-1334U, 12 threads, 16 GB RAM), 2026-12-25 11:58 UTC, commit be65658 (+ uncommitted changes), model claude-opus-5-5, 28 model calls._

**Local model (Ollama)**: not measured on this machine (run `npm run compare` on a PC with Ollama running)


### Intent of a typed command the rules leave open (dev split)

Commands from the intent eval for which the rule fast path gives no answer (intent-rules classifyByRules returns nothing). The model gets the app's classifier request (the one model-router classifyIntent sends). A command about student records is never sent to a cloud model; it is counted apart. With no model the app treats such a command as general chat, which is the "rules alone" figure. Test-split commands are not sent (call budget).

**Rules alone (no model)**: **13.9%** (5/36)
- 36 commands; none was held back as student data.

Failures (dev split only; 31):
- "wat is my next class" (typo): expected SCHEDULE_QUERY, got GENERAL_CHAT
- "brig up the DIU portal" (typo): expected PORTAL_OPEN, got GENERAL_CHAT
- "what Blloom's level does 'Design a database schema' sit at" (typo): expected BLOOM_CLO_MAP, got GENERAL_CHAT
- "am I free at 10:30 on Thursday?" (clean): expected SCHEDULE_QUERY, got GENERAL_CHAT
- "I need a reminder for the department seminar tooday" (typo): expected REMINDER_SET, got GENERAL_CHAT
- "what bloom's level does 'evaluate sorting algorithms' sit at" (typo): expected BLOOM_CLO_MAP, got GENERAL_CHAT
- "wite an email to my students about extending the deadline" (typo): expected EMAIL_DRAFT, got GENERAL_CHAT
- "whihc room is my HUM101 lecture in on Monday" (typo): expected SCHEDULE_QUERY, got GENERAL_CHAT
- "brng up the DIU portal" (typo): expected PORTAL_OPEN, got GENERAL_CHAT
- "what Bloom's level does 'Evluate sorting algorithms' sit at" (typo): expected BLOOM_CLO_MAP, got GENERAL_CHAT
- "what Bloom's level does 'Design a database schema' sit at" (clean): expected BLOOM_CLO_MAP, got GENERAL_CHAT
- "alerrt me 10 minutes before the EEE1345 lecture" (typo): expected REMINDER_SET, got GENERAL_CHAT
- "has anyone emaled me" (typo): expected EMAIL_FETCH, got GENERAL_CHAT
- "am I free at 3:15pm on Monday?" (clean): expected SCHEDULE_QUERY, got GENERAL_CHAT
- "Map my CLOs to Blloom's levels" (typo): expected BLOOM_CLO_MAP, got GENERAL_CHAT
- "what Blom's level does 'Explain the OSI model' sit at" (typo): expected BLOOM_CLO_MAP, got GENERAL_CHAT
- "how many clases do I have on Monday" (typo): expected SCHEDULE_QUERY, got GENERAL_CHAT
- "I want to talk to the local modeel instead" (typo): expected MODEL_SWITCH, got GENERAL_CHAT
- "has anyonne emailed me" (typo): expected EMAIL_FETCH, got GENERAL_CHAT
- "corrcet Mehedi's ID in MAT2137" (typo): expected DATA_EDIT, got GENERAL_CHAT
- "whaat's the pass rate for CSE221" (typo): expected DIU_PORTAL_QUERY, got GENERAL_CHAT
- "what Bloo'ms level does 'Explain the OSI model' sit at" (typo): expected BLOOM_CLO_MAP, got GENERAL_CHAT
- "strt the BLC portal" (typo): expected PORTAL_OPEN, got GENERAL_CHAT
- "start usinng Gemini" (typo): expected MODEL_SWITCH, got GENERAL_CHAT
- "Switch to Gemni" (typo): expected MODEL_SWITCH, got GENERAL_CHAT
- "has anyone emaailed me" (typo): expected EMAIL_FETCH, got GENERAL_CHAT
- "Who failled ICE205 in the portal results?" (typo): expected DIU_PORTAL_QUERY, got GENERAL_CHAT
- "what Bloom's level does 'Apply Ohm's law to solve circuits' sit at" (clean): expected BLOOM_CLO_MAP, got GENERAL_CHAT
- "suggest better action versb for HUM101 CLOs" (typo): expected BLOOM_CLO_MAP, got GENERAL_CHAT
- "compose a polite emil declining the invitation" (typo): expected EMAIL_DRAFT, got GENERAL_CHAT
- "amar somporke koto jano?" (banglish): expected MEMORY_STATUS, got GENERAL_CHAT

**Claude (signed-in login)**: **100.0%** (34/34); per item median 2.5 s, p90 3.5 s; 22.1 items/min
- 36 commands; 2 about student records were not sent (local only).
_Measured: razi-aopl (13th Gen Intel(R) Core(TM) i5-1334U, 12 threads, 16 GB RAM), 2026-12-25 11:58 UTC, commit be65658 (+ uncommitted changes), model claude-opus-5-5, 34 model calls._

**Local model (Ollama)**: not measured on this machine (run `npm run compare` on a PC with Ollama running)


### Plain answers to ten short general questions (time only)

Ten short general questions (eval/compare/plain-questions.json) through the model router with the app's own chat system prompt, as a chat message is sent. No accuracy is scored. "First text" is when the first words arrive; the router receives a local answer in one piece, so only the whole-answer time exists for the local model on this route.

**Rules alone (no model)**: n/a (needs a model)

**Claude (signed-in login)**: n = 10; first text median 1.6 s, p90 2.2 s; whole answer median 4.4 s, p90 5.6 s; 14.3 items/min
- Answer length: median 816 characters.
_Measured: razi-aopl (13th Gen Intel(R) Core(TM) i5-1334U, 12 threads, 16 GB RAM), 2026-12-25 11:58 UTC, commit be65658 (+ uncommitted changes), model claude-opus-5-5, 8 model calls (2 answers reused from an earlier run)._

**Local model (Ollama)**: not measured on this machine (run `npm run compare` on a PC with Ollama running)


### Weak-CLO explanation (why a CLO is weak, what to change): local only by design

The explanation is written from a class's results, so the app sends it to the local model only (shadsync/explain.js, localOnly). The request is the app's (prompt, JSON schema, 900 tokens), one attempt per scenario; "right" means it passed the automatic fact check (explain-check.js: every weak CLO covered, no invented numbers). 8 synthetic scenarios (eval/data/explain-scenarios.json).

**Rules alone (no model)**: n/a (with no local model the app writes a plain explanation by code)

**Claude (signed-in login)**: not sent to a cloud model (by design)
not sent to a cloud model: student results stay on this computer

**Local model (Ollama)**: not measured on this machine (run `npm run compare` on a PC with Ollama running)

## What these numbers do not show

- The data is synthetic and was written by the same author as the rules, so the rules are favoured on it, most of all on the dev split they were tuned on. Real teacher papers will score lower for every column.
- One machine and one network per column. Claude's times include starting the command-line tool for every call, as in the app.
- Accuracy on the dev split is listed with its failures; the held-out test split is run once and reported as counts only (QUALITY.md).
