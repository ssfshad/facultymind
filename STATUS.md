# FacultyMind — Project Status Report

**Audit date:** 2026-10-29
**Audited by:** Claude Code (takeover audit, no source files modified)
**Environment:** Windows 11 Pro 26100 · Node 22.16.0 · npm 10.9.2 · Electron 32.3.3 · Ollama running locally with `qwen2.5:3b-instruct`

> Labels used below: **VERIFIED** = I ran it and saw the result. **READ** = found by reading the code, not executed. **UNVERIFIED** = would need UI click-through, credentials or a clean machine.

---

## 0. Headline findings

1. **The app installs, launches and builds.** `npm install` is clean, `electron .` starts with no crashes, all 6 DB migrations run, and an unpacked Windows build succeeds. 11 of the 13 test scripts pass.
2. **Student-data "encryption" is fake.** Real student names are saved as `"<name>_enc"` in plain text (e.g. `Rahman_enc`). `anonymise()` is never called anywhere, and raw student names are sent to the AI. This breaks the project's own #1 non-negotiable rule.
3. **Choosing GPT-4o can never work.** Its key is saved under `openai` but looked up under `gpt4o`.
4. **When the active model is Ollama (the current setting), the Cortex features silently switch off:** greeting, proactive check-ins, daily training and email classification. They all need an API key for the active model, and Ollama doesn't have one.
5. **ShadSync is hard-wired to ICE301.** Every course reads the `ice301_assessment_meta` setting. The other 3 courses return empty results, and their POs show 0%.
6. **The demo transfer path can lose data.** `db:export` copies only the `.db` file while SQLite is in WAL mode, so recent writes still in the `-wal` file are left behind.
7. **There is no git repository.** Nothing here is under version control.

---

## 1. What the software is supposed to do

FacultyMind is an offline-first **Windows desktop app (Electron)** for university faculty at Daffodil International University (DIU), Bangladesh. It was built solo by Shad for a competition MVP showcase on **May 16, 2026**, which has now passed. A professor installs it, sets a PIN and enters API keys, and then manages their academic work through a chat interface plus dedicated modules:

| Module | Purpose |
|---|---|
| **Chat + intent router** | Requests in plain English → AI intent classifier → module handler (`module-router.js`, 20 intents) |
| **ShadSync** (signature OBE engine) | Student marks → CLO → CO → PO attainment, gap detection (<60%), BAETE accreditation PDF |
| **Bloom's Engine** | PDF/DOCX/image upload → text extraction (MarkItDown / pdf-parse / Tesseract OCR) → Bloom's level per exam question / CLO, quiz generation, "Syllabus Doctor" CO-vs-weekly-plan gap analysis, CLO knowledge base with local embeddings |
| **Cortex** | Proactive "Jarvis" layer: activity log, rules written in plain English, AI thought journal, daily self-training, timed check-ins |
| **Email Intelligence** | Gmail OAuth, categorise and prioritise, rules, AI draft replies, high-priority alerts |
| **Smart Schedule** | Timetable, 30-min pre-class OS notifications, lesson log |
| **Local Vault** | Notes / links / passwords (AES-GCM), Fuse.js search |
| **DIU Portal** | Local marks/attendance/grade screens modelled on the DIU Teachers Portal, plus embedded `<webview>`s of the real DIU / BLC portals |
| **WhisperFlow** | Press-to-record voice → OpenAI Whisper |
| **Security** | PIN lock (PBKDF2), OS keychain via keytar, field encryption |

**AI providers in the code today:** Claude (`claude-sonnet-4-20250514`), GPT-4o, Gemini (`gemini-1.5-pro`), OpenRouter (default sub-model `minimax/minimax-m2.5:free` in your DB) and **local Ollama (`qwen2.5:3b-instruct`, currently active)**. Note that `.claude/CLAUDE.md` still says cloud-only, and BUGLOG's LIMIT-007 still says local models aren't integrated. Both are out of date.

**Last work (no git, so taken from file dates and handover notes):** late May 2026. The work was on the Bloom's CLO mapper's fast rule-based engine, the Syllabus Mapper, and a planned "syllabus pipeline overhaul" (`.kiro/plans/2026-05-29-1900-…`) to fix 7–9 min run times, made-up Course Outcomes, and the switch from deepseek-r1:8b → qwen2.5:3b for 8 GB-RAM machines. The model switch is in the code (`main.js:40-48`). The installer in `dist/` is dated 2026-05-30.

---

## 2. What currently WORKS (verified by running)

| Check | Result |
|---|---|
| `npm install` | ✅ "up to date, audited 620 packages". Native modules (better-sqlite3, keytar, sharp) build/load fine |
| `npm run dev` (app launch) | ✅ Window shown, all 6 migrations OK, DB opened at `%APPDATA%\facultymind\facultymind.db`, no uncaught exceptions. The log recorded a successful PIN unlock during my run (I didn't type it; I assume that was you at the window) |
| Local AI (Ollama) | ✅ Reachable; `qwen2.5:3b-instruct` replied in 0.4 s |
| Local embedding model | ✅ `all-MiniLM-L6-v2 loaded` at startup |
| Windows build | ✅ `electron-builder --win --dir` (output to a temp folder; your `dist/` is untouched) succeeds. Not code-signed |
| ShadSync attainment (ICE301) | ✅ Matches DUMMYDATA.md exactly: CLO1 66.3 · CLO2 67.9 · CLO3 64.4 · CLO4 65.7 · CO1 67.1 · CO2 64.9 · PO1 66.2 · PO2 65.8 · PO3 64.9 · PO5 66.0 |
| PDF/DOCX extraction | ✅ pdfkit-generated sample PDFs **now extract fine** (via MarkItDown), so **BUG-020 looks resolved**. The proposal DOCX also extracts (33k chars) |
| Vault passwords | ✅ Stored as real AES-GCM ciphertext (but see the hard-coded key in §6) |
| DB contents | 4 courses, 35 students (all ICE301), 975 CLO knowledge-base rows, 6 schedule entries, 3 vault items |

### Test scripts (`scripts/test-*.js`; no test runner, no `npm test`)

| Script | Result |
|---|---|
| test-10q-stress | ✅ 10/10 |
| test-20q | ✅ 20/20 |
| test-25q | ✅ 25/25 |
| test-dbms-gaps | ✅ 6/6 |
| test-finite-automata | ✅ 10/10 |
| test-ice431 / -audit / -word | ✅ 8/8 each |
| test-word-format | ✅ 8/8 |
| test-syllabus-mapper | ⚠️ exits 0 but prints **✗ "CO2 gap detected (Domain Mismatch)"**: CO2 is flagged under the wrong gap type, and CO3's suggested rewrite is garbled ("…phasor and ram and impedance an") |
| test-clo-mapper-fast | ❌ exit 1 — 18/19 (95%). `Q3(a)` expected C3, got C5 (verbs "implement, verify") |
| test-ice2345 | ❌ **4/10 = 40%** (exits 0, so the failure is easy to miss). Wrong on "combine", "find", "show", "define+compare" |
| test-orin-doc | ❌ crashes: `ENOENT … C:\Users\Anxiety\Desktop\Course_Profile.docx` (hard-coded path to a file that no longer exists) |

The handover note of 2026-05-24 said "all tests passing", but that's no longer true for ice2345 / clo-mapper-fast.

---

## 3. What's BROKEN or crashes

| # | Problem | Evidence |
|---|---|---|
| B1 | **Gmail is disconnected.** The stored refresh token is rejected; the monitor logs `[Email Monitor] Polling error: invalid_grant` every 2 min forever and never asks you to re-authenticate | VERIFIED (startup stderr); `notifications.js:85-89` |
| B2 | **GPT-4o can't be used.** Keys are saved as `openai` (`settings.js:332`, `app.js:257`) but `ai:send` looks up `getKey(activeModel)` = `gpt4o` (`main.js:489`) → "No API key set for gpt4o" | READ |
| B3 | **Cortex / email classification silently off on Ollama.** `proactive-engine.js:79-81`, `notifications.js:38-39`, `main.js:214-215`, `main.js:1635`, `main.js:683-684` all need `getKey(activeModel)`; with `ollama` that's `null` → returns early. Greeting, check-ins, daily training and email categories never run in the current configuration | READ (and the startup log shows no greeting) |
| B4 | **ShadSync only works for ICE301.** `shadsync-queries.js:4` always reads `ice301_assessment_meta`; ICE401/ICE205/ICE420 return no CLOs and POs show **0%** instead of "no data" | VERIFIED |
| B5 | **`db:export` can produce an incomplete backup.** `fs.copyFileSync` of the main file while in WAL mode (`main.js:1554`, `db.js` sets WAL). Same issue in `vault:change-path` (`main.js:859`). `db:import` (`main.js:1572`) leaves the old `-wal/-shm` files next to the new DB, which can corrupt it | READ |
| B6 | **Installer ≠ dev build.** `bin/converter.exe` (MarkItDown, the *primary* extractor) is **not bundled** in the packaged app (verified in the build output), so installed copies silently fall back to pdf-parse, which keeps less of the document structure. Question splitting / accuracy will differ from what you tested | VERIFIED |
| B7 | **`electron-builder.yml` is ignored.** Build log: `loaded configuration file=package.json ("build" field)`. Everything in the yml (artifact name, seed `extraResources`, NSIS VC++ include, `npmRebuild`, mac entitlements, `afterSign`) has no effect | VERIFIED |
| B8 | **Bloom's key fallback sends the wrong provider's key.** `main.js:1022-1023` and `1116-1117`: if there's no key for the active model, it grabs the `openai` key and sends it to *the active provider* (e.g. Claude); it also looks up `anthropic`, a service name that doesn't exist (keys are stored under `claude`) | READ |
| B9 | **The chat command "switch to …" only knows claude/gpt4o/gemini** (`module-router.js:392`), so you can't switch to Ollama/OpenRouter by voice/chat | READ |
| B10 | **Gemini model is retired.** `gemini-1.5-pro` (`model-router.js:283`) was retired by Google in 2025, so Gemini calls will fail. `claude-sonnet-4-20250514` (`:245`) is also old | READ |
| B11 | **Quitting runs an AI call first.** `window-all-closed` (`main.js:277-298`) awaits a "daily synthesis" AI call before quitting, so closing the window can hang. It also only checks `keychain`, not `portableConfig` | READ |
| B12 | **The OAuth flow can wedge port 3000.** If you close the browser without finishing, the local server in `email-backend.js:71-125` never times out; the next attempt fails with "Port 3000 is in use" until restart | READ |

---

## 4. What's HALF-BUILT

- **SQLCipher whole-file encryption** — BUG-002, still open. The DB file is plain SQLite.
- **Student field encryption** — the columns exist (`name_enc`, `student_id_enc`), but nothing encrypts them (see §6-S1).
- **Anonymisation layer** — `anonymise()` / `reAssociate()` exist in `encryption.js:67-108` and have **zero callers**.
- **PIN session lock** — `auth.js` tracks session timeout, but the main process never checks it before handling IPC; the lock is only a renderer-side screen.
- **ShadSync for multiple courses** — only ICE301 has assessment metadata, CLO maps and students.
- **Portal open via chat** still answers "Quick Portal module is coming in Sprint 3" (`module-router.js:357`), even though the portal tab exists.
- **Syllabus pipeline overhaul** (`.kiro/plans/2026-05-29-1900-…`) — the model switch is done. Still unconfirmed: whether the input/output caps were reduced, the "Chapter vs Week" downstream fixes, and the structural guard against made-up COs.
- **PaddleOCR / CLO-mapper verification plans** — their runtime checklists are all unchecked `[ ]`.
- **Sprint 3 remaining:** 3.20 clean-machine install test, 3.21 competition-laptop transfer, 3.22–3.23 demo rehearsals.
- **Offline first run** — Tesseract language data (`ocr-engine.js:35`) and the embedding model (`embedding-engine.js:56`) download into userData on first use, so an offline laptop can't OCR or do KB search the first time. The `eng.traineddata` in the repo root isn't wired in.
- `stubHandler()` (`module-router.js:486`) — defined, no longer used.
- Many `*-preview.html` pages in `src/renderer/` look like UI-redesign mockups, not live screens.

---

## 5. Bugs and risky code (file:line)

| Severity | Location | Issue |
|---|---|---|
| High | `shadsync-engine.js:24-41` | Sums over `marks` rows but divides by `students.length`; a student without a marks row lowers the average. With 0 students, `below_count/students.length` → NaN. If a CLO maps to no assessments, `totalMaxMarks` = 0 → NaN/Infinity |
| High | `main.js:1554`, `:859`, `:1572` | WAL-unsafe copy/restore (B5). Use `db.backup()` |
| Medium | `module-router.js:596` | `JSON.parse` of a small local model's free-text output; any extra text → generic error. Same pattern in `main.js:1264` |
| Medium | `main.js:67` | Ollama "model exists" check uses `startsWith(name.split(':')[0])`, so `qwen2.5:14b` counts as a match for `qwen2.5:3b-instruct` |
| Medium | `notifications.js:41` | Re-classifies the same 20 emails with the AI every 2 minutes (no cache by message id) |
| Medium | `proactive-engine.js:228` | When the AI answers `SILENT`, `markFired` isn't called, so the "periodic" trigger calls the AI every 5 min indefinitely |
| Medium | `proactive-engine.js:60` | Rate-limit state is in memory only; every restart re-fires greeting/periodic |
| Low | `schedule-manager.js:36,72` | "Notified today" key uses UTC date (`toISOString`); in Bangladesh (UTC+6) classes before 06:00 get the previous day's key. Also adds a `settings` row per class per day, forever |
| Low | `main.js:5-12` | `crash.log` grows forever; every renderer console message containing the word "error" is appended |
| Low | `main.js:226` | Comment says "loads 14b"; the model is now 3B |
| Low | `auth.js:13-16` | Lockout counter is in memory; restarting the app resets it. PIN minimum is 4 digits |
| Low | `main.js:1438` | Folder scan converts every image to a JS number array (`Array.from(buffer)`) for IPC, roughly 8× memory use per image |
| Low | `scripts/test-orin-doc.js:8` | Hard-coded Desktop path |

---

## 6. Security issues

| # | Severity | Location | Issue |
|---|---|---|---|
| S1 | **Critical** | `seeder.js:96`, `shadsync-queries.js:45-47`, `module-router.js:627`, read back by `.replace('_enc','')` at `shadsync-queries.js:24`, `main.js:899/974`, `module-router.js:241/287` | **Student names/IDs stored in plain text** under columns labelled AES-256. The UI-entered path actually stores the real name in `name_anon` (the "anonymous" column). Verified in DB: `Rahman_enc`, `Hossain_enc`… |
| S2 | **Critical** | `encryption.js:67` (no callers); `main.js:511` + `module-router.js:578-595` | **Raw student data goes to cloud AI.** Every first chat message (e.g. "add student Karim Hossain to ICE301") is sent unmodified to the intent classifier and then the data-add prompt. With a cloud model active, that leaves the machine |
| S3 | **High** | `encryption.js:16` | **Hard-coded vault key** `'facultymind_shadsync_vault_aes256_key_v1_2026!!'`. Anyone with the source + DB file can decrypt every vault password/note. The code comment acknowledges this |
| S4 | **High** | `email.js:238-239` + CSP `index.html:7` (`script-src 'unsafe-inline'`) | **Stored XSS from email.** Gmail subjects are inserted with `innerHTML` unescaped; the CSP allows inline handlers, so a subject like `<img src=x onerror=…>` runs script in the app, which can then call `window.api.keys.get('claude')` |
| S5 | **High** | `main.js:456-463`, `preload.js:26` | `keys:get` returns **raw API keys to the renderer**. Combined with S4, an email can steal keys. Renderer should only get "is set: yes/no" |
| S6 | **High** | `main.js:428-439` | **PIN lock is cosmetic.** No IPC handler checks `auth.isSessionActive()`; any renderer code (or DevTools) can read vault/students/keys while "locked" |
| S7 | Medium | `main.js:154-155` | `sandbox: false` + `webviewTag: true`, with **no** `will-attach-webview`, `will-navigate` or `setWindowOpenHandler` guards. The main window can be navigated to arbitrary URLs and webviews can be attached with any prefs |
| S8 | Medium | `email-backend.js:63-67` | OAuth flow has no `state` parameter (no CSRF protection); the callback server accepts any local request |
| S9 | Medium | `portable-config.js:25` | Fixed PBKDF2 salt `'portable-config-salt'` |
| S10 | Medium | `npm audit` | 31 vulnerabilities (2 critical, 26 high); **12 in production deps** incl. `protobufjs` (critical), `axios` 1.14 (high), `form-data`, `adm-zip`, `@xmldom/xmldom`, `sharp` |
| S11 | Low | `.env` (root) | Real Google OAuth client ID/secret on disk. It's gitignored, and the code migrates them to keytar on first use, so delete it after confirming the keychain has them. `emailbridge-main/.env` holds a Supabase *publishable* key (expected to be public) |
| S12 | Low | `main.js:767`, `:1203` | PDF export loads renderer-supplied HTML into a hidden window; it's isolated (no preload), so the risk is low |
| S13 | Low | `auth.js:25`, `:85` | 310k-iteration `pbkdf2Sync` on the main thread freezes the UI for ~0.3–0.5 s per PIN check (security is fine; it's a UX cost) |

---

## 7. Performance concerns

- **MarkItDown extraction takes 15–30 s per document**, even a 1-page PDF (VERIFIED: 29.9 s, 15.7 s, 16.0 s). `converter.exe` is a packed Python binary that starts cold on every call. The faster pdf-parse/mammoth path only runs as a fallback.
- **Syllabus Mapper 7–9 min** (from your own plan doc; not re-measured, since I had no real syllabus file; `Course_Profile.docx` is gone).
- **Constant background AI calls:** periodic Cortex every 5 min (worse when `SILENT`), email re-classification of 20 emails every 2 min, an AI call on every quit. Expensive on cloud keys and slow on a CPU-only Ollama.
- **Startup work:** Ollama warm-up + ONNX embedding load + email sync all fire at window show.
- **Bundle size:** `app.asar` is **252 MB** (onnxruntime, transformers, tesseract, googleapis, sharp); the existing installer is 176 MB.
- **Renderer monoliths:** `blooms.js` 103 KB, `main.css` 120 KB **plus** `bento-theme.css` 45 KB and 10 other stylesheets, all loaded at once; inline-style HTML strings throughout.
- `vault:get` (`main.js:788`) does `SELECT *` on every view; fine now (3 rows), but it won't scale.

---

## 8. Code quality / messy parts

- **No version control.** Highest-leverage fix.
- **`main.js` is 1,700 lines** with ~80 IPC handlers, and duplicate key-lookup boilerplate copied ~15× (`keychain || portableConfig` → `getKey`). One `getApiKey(service)` helper would fix B2, B3 and B8 together.
- **Two huge engines:** `syllabus-mapper.js` (1,500 lines / 91 KB) and `clo-mapper-fast.js` (1,000 lines).
- **Duplicated PDF-export handlers** (`shadsync:export-pdf` ≈ `blooms:export-pdf`).
- **Two conflicting build configs** (package.json `build` vs `electron-builder.yml`).
- **Clutter in the repo root:** `crash-log*.txt`, `debug-output*.txt`, `test-ocr*.mjs`, `test-mapper.js`, `switch_model.js` (a one-off that writes to your real DB by absolute path), `eng.traineddata` (5 MB, unused), and a mis-pasted file `CUsersAnxietyDesktopfacultyminddocsproposal_text.txt`.
- **`scripts/` has ~25 one-off patch scripts** (`_fix-fc.js` … `_fix-fc10.js`, `_patch-chat.ps1`, `_final-patch.js`), probably from fixes applied by scripted text replacement.
- **Backups mixed into src:** `chat.js.bak`, `main.css.backup-pre-redesign`, 7 `*-preview.html` mockups, `tokens-demo.html`.
- **`emailbridge-main/`** is an unrelated React + Supabase + Telegram web app (made with Lovable) sitting inside this repo.
- **Docs drift:** CLAUDE.md (stack, deadline), BUGLOG (BUG-020 now appears fixed, LIMIT-007 outdated, "Fixed Bugs: none — project not started"), SPRINTS 2.12 refers to a `shadsync-reports.js` that doesn't exist. Handover files are in `.claude/memory/` with broken UTF-8 (mojibake).
- **Inconsistent course-code casing** in data (`ice301` vs `ICE401`); patched around in the UI (BUG-009) rather than in the data.
- **No automated test runner;** tests are ad-hoc scripts, some exit 0 on failure.

---

## 9. Prioritised roadmap

### Priority 1 — Safety net (do first, ~½ day)
1. `git init`, add a real `.gitignore` (add `dist/`, `*.txt` logs, `emailbridge-main/` if it's separate) and commit the current state as the baseline.
2. Back up `%APPDATA%\facultymind\` (DB + `-wal` + `-shm`) before any migration work.
3. Fix `db:export` / `db:import` / `vault:change-path` to use `db.backup()` and handle WAL files (B5). This protects every later step.

### Priority 2 — Data protection, the project's core promise (~2–3 days)
4. Make student encryption real: `encryptField` for `name_enc`/`student_id_enc`/`enrollment_no_enc`, plus a **migration** that converts existing `"X_enc"` rows; fix the UI path that stores real names in `name_anon` (S1).
5. Replace the hard-coded vault key with a key derived from the PIN, or a random key stored in keytar; re-encrypt existing vault rows (S3).
6. Wire `anonymise()` / `reAssociate()` into every cloud-bound call that carries student data, or scrub names before intent classification (S2).
7. Close the XSS → key-theft chain: escape email fields (S4), stop returning raw keys to the renderer (S5), drop `'unsafe-inline'` from `script-src`, add navigation/webview guards (S7).
8. Enforce the session in the main process for sensitive IPC (S6).

### Priority 3 — Make the advertised features actually work (~2–3 days)
9. Add a single `getApiKey(provider)` helper with a model→service map (`gpt4o→openai`, `ollama→none`). This fixes B2, B3 and B8 at once and turns Cortex/email classification back on under Ollama.
10. ShadSync multi-course: store assessment metadata per course (B4) and fix the averaging/NaN bugs (§5).
11. Gmail: catch `invalid_grant` → clear the token and show "Reconnect Gmail" in the UI (B1); add an OAuth timeout + `state` (B12, S8).
12. Update retired model IDs (B10) and add Ollama/OpenRouter to chat-based model switching (B9).
13. Pick one build config (B7), bundle `converter.exe` and Tesseract data / embedding model for offline first run (B6), then run `npm audit fix` on production deps.

### Priority 4 — Accuracy and speed (~1 week)
14. Fix the failing mapper tests (ice2345 at 40%, clo-mapper-fast Q3a) and make all test scripts exit non-zero on failure; add `npm test`.
15. Finish the syllabus pipeline overhaul (gap-type mislabel, garbled rewrite, no made-up COs, <5 min on 8 GB RAM).
16. Speed up extraction: try pdf-parse/mammoth first and use MarkItDown only when structure is needed, or keep the converter running between calls.
17. Throttle background AI: cache email classification by id, fix the `SILENT` loop, persist rate limits, drop the quit-time AI call (B11).

### Priority 5 — Cleanup and release (~2 days)
18. Remove or move clutter (§8), split `main.js` IPC by module, sync CLAUDE.md / BUGLOG / SPRINTS with reality.
19. Sprint 3 leftovers: clean-machine install test, transfer test, signed installer.

---

## 10. Open questions for Shad

1. **What's the goal now?** The May 16 competition has passed. Is the target a new deadline, real day-to-day use at DIU, or something else? This decides whether to polish the demo or harden for real data. (The "Context from me" part of your request was left as the template placeholder, so I didn't get your notes.)
2. **Local-first or cloud-first AI?** The code has moved to Ollama + OpenRouter as defaults, but CLAUDE.md says "Claude default, FINAL — DO NOT CHANGE". Which is the real direction? Should I update CLAUDE.md?
3. **Is there real student data in the DB,** or only the ICE301 demo seed? That decides how careful the encryption migration (Priority 2) has to be.
4. **`emailbridge-main/`**: part of FacultyMind (e.g. a future Telegram bridge), or a separate project I should leave alone / move out?
5. **OK to `git init`** and commit the current state as a baseline? (I haven't done it.)
6. **DIU Portal module**: the local marks/attendance/grade screens look like a stand-in modelled on the real DIU Teachers Portal. Is that intended as a demo stand-in, or should it eventually sync with the real portal?
7. **Email module**: still in scope? Gmail needs reconnecting either way.
8. **Can you re-share `Course_Profile.docx`** (Orin ma'am's document) and any real syllabus, so I can measure the Syllabus Mapper's actual speed and accuracy?
