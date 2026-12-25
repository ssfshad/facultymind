# FacultyMind — Bug Log
# Claude Code: READ THIS AT THE START OF EVERY SESSION.
# Fix all OPEN bugs before adding any new feature.
# Shad: add bugs here as you find them during testing.
#
# UPDATE 2026-10-29: the takeover audit's reproduced bugs (IDs like S1, B5, D1, SH2)
# are tracked in /STATUS.md §5, §6 and §11, each with a test in tests/ flagged
# { todo: '<ID>' }. Fixes are logged here as they land.

---

## How to Use This File

When a bug is found:
  [OPEN] BUG-XXX | Module | Short description | Found: date

When fixed:
  [FIXED] BUG-XXX | Module | Short description | Fix: what was done | Fixed: date

Priority levels:
  CRITICAL  — app crashes or data loss. Fix before anything else.
  HIGH      — feature broken, demo affected. Fix same session.
  MEDIUM    — feature partially broken. Fix before sprint ends.
  LOW       — cosmetic or minor. Fix in Sprint 3 polish.

---

## Active Bugs

### Known-bug (`todo`) tests closed, 2026-12-11 (Fable, office PC, branch fable/todo-bugs; home PC merges)
[FIXED] BUG-A2 | Security | LOW | Numeric PIN over IPC crashed pbkdf2 with a raw TypeError | Fix: PIN coerced to string, length check gives "at least 4 digits"; verifyPin treats a non-string as a wrong PIN | Fixed: 2026-12-11
[FIXED] BUG-A1 | Security | MEDIUM | 30 s lockout after 3 wrong PINs was in memory only: restart cleared it | Fix: attempts + lock expiry mirrored to the settings table (auth_failed_attempts / auth_locked_until), re-read on every verify | Fixed: 2026-12-11
[FIXED] BUG-MR1 | Router | MEDIUM | Model JSON wrapped in prose ("Sure! Here is the JSON: {…}") was rejected by JSON.parse | Fix: src/utils/json-loose.js parseJsonLoose (fence strip + balanced-brace scan) at the three parse sites in module-router; 7 unit tests | Fixed: 2026-12-11
[FIXED] BUG-MR2 | Router/Portal | LOW | "open BLC" answered "Quick Portal module is coming in Sprint 3"; the data.action it sent ('open_portal') had no renderer handler | Fix: returns the 'navigate' action with view 'portal' + portal name; DashActions calls PortalsModule.show('diu'|'blc') | Fixed: 2026-12-11
[FIXED] BUG-B9 | Router | LOW | "switch to local AI" by chat | Already handled ('ollama' in the list); todo flag removed | Fixed: 2026-12-11
[FIXED] BUG-SY1 | Syllabus Doctor | MEDIUM | COs under 25 characters ("Analyze DC circuits.") silently dropped | Fix: a CO needs two words and 12 characters; table-cell rejections unchanged; legacy mapper regression green | Fixed: 2026-12-11
[FIXED] HARDEN-1 | Syllabus Doctor | LOW | analyzeManualInput(null) threw | Fix: extractCourseOutcomes coerces null to '' → EXTRACTION_FAILED | Fixed: 2026-12-11
[FIXED] BUG-C1 | Cortex | MEDIUM | A SILENT answer skipped markFired, so the ambient check-in asked the model every 5-minute tick | Fix: SILENT counts as this interval's check-in | Fixed: 2026-12-11
[FIXED] BUG-B12 | Email | MEDIUM | Abandoned Gmail sign-in kept port 3000 bound until restart ("Port 3000 is in use") | Fix: one pending sign-in in module state; a new Connect cancels it and re-listens after the socket closes; 5-minute timeout frees the port; test rewritten (old one could only pass with the bug) | Fixed: 2026-12-11
[FIXED] BUG-BL12 | Blooms | MEDIUM | .txt/.md/.csv uploads failed with "Unsupported file type: text/plain" unless converter.exe (MarkItDown) was present, so installed copies could not read a saved syllabus or question list; also why the 4 S2 cloud-path tests failed on machines without the converter | Fix: text MIME types decoded directly in extractText (BOM stripped, empty file reported) | Fixed: 2026-12-11
[FIXED] BUG-B10 | AI | HIGH | Retired cloud model IDs: claude-sonnet-4-20250514, gemini-1.5-pro (every Gemini call failed); gpt-4o retires 2027-01-14 | Fix: CLOUD_MODEL_DEFAULTS (claude-opus-5-5, gemini-2.5-pro, gpt-4o) + setCloudModel/getCloudModel; main.js loads overrides from settings keys cloud_model_<provider>, so an ID can be changed without a release; 3 tests | Fixed: 2026-12-11
[FIXED] HARDEN-2 | Portal | LOW | diu:saveMarks with a partial row zeroed the other marks | Fix: rows merged with the stored diu_marks row; non-numeric/negative values and rows without studentId rejected; UI unchanged (sends every field) | Fixed: 2026-12-11

### MVP button sweep, 2026-12-07 (scratch demo profile, provider Claude (my login))
[FIXED] BUG-LAB2 | Shell | HIGH | Email, Local Vault, Quick Portal and DIU Teachers Portal were hidden behind the Labs switch (LAB1) → Shad: they are core features. Fix: always shown; the switch now only controls the background assistant; the email monitor runs whenever Gmail is connected | Found + fixed: 2026-12-07
[FIXED] BUG-EM1 | Email | HIGH | Clicking an email does nothing: no full view, no attachments (list keeps 2,000 chars of text/plain only) | Fix: email:get + reader (sandboxed HTML, cid: images inline, Open/Save attachments; programs and macro files are save-only) | Fixed: 2026-12-07
[FIXED] BUG-EM2 | Email | HIGH | Inbox waits for AI categorisation of all 20 emails (format=full) before showing anything; every poll re-classifies the same emails | Fix: list via format=metadata, shown at once with instant rule categories; AI categories pushed later, cached per message | Fixed: 2026-12-07
[FIXED] BUG-EM3 | Email | MEDIUM | EmailModule.init() runs on every visit to Email → listeners stack up (one Connect click = N OAuth flows, N fetches) | Fix: wire once | Fixed: 2026-12-07
[FIXED] BUG-EM4 | Email | MEDIUM | Expired/revoked Gmail login (invalid_grant, seen on this PC) shows only "Connect Gmail" with no reason; a fetch error would be a raw alert | Fix: reason shown, invalid_grant → reconnect prompt | Fixed: 2026-12-07
[FIXED] BUG-SS6 | ShadSync | MEDIUM | Manage Data: empty/unknown Course ID → raw alert "Error saving data: FOREIGN KEY constraint failed"; Course ID is free text | Fix: Course is a dropdown of existing courses; required fields checked first; main returns plain messages (no course / unknown course / unknown student; FK and UNIQUE errors translated); saveMarks reports 0 rows matched | Fixed: 2026-12-07
[RETRACTED] BUG-SS7 | ShadSync | Create IS in the CLO Bloom list; the sweep printed only the first 5 options
[FIXED] BUG-SET2 | Settings | LOW | AI Thought Journal → Refresh with no thoughts stays on "Loading…" forever | Fix: empty journal shows a message | Fixed: 2026-12-07
[FIXED] BUG-SCH3 | Schedule | MEDIUM | A class can be edited but never deleted (edit modal has only Cancel/Save) | Fix: Delete class button in the edit modal (with confirm); Save now says what is missing and checks end > start | Fixed: 2026-12-07
[FIXED] BUG-BL11 | Blooms/AI | HIGH | Lesson Plan ignores the chosen provider: "auto-routes" to OpenRouter (all 6 free models now 404) then the local model, so Claude (my login) is never used and it is slow | Fix: when the teacher has chosen Claude (my login), OpenRouter/local auto-routing is skipped (model-router keepsAutoRouting) | Fixed: 2026-12-07
[FIXED] BUG-VC2 | Chat | LOW | Mic button: a click does nothing (press-and-hold only, no hint); needs an OpenAI key, otherwise "Transcription failed" after recording | Fix: no OpenAI key → says so in chat; a click instead of a hold → hint; release during mic start-up no longer leaves it recording | Fixed: 2026-12-07
[FIXED] BUG-AI3 | AI | HIGH | At every start, with the local model running, Claude (my login) was switched to Local AI and saved (it needs no key, and the startup check read "no key" as "not usable") | Fix: startup check uses api-key isUsable() | Found + fixed: 2026-12-07
[FIXED] BUG-VA4 | Vault | LOW | Pin button had no handler (it just opened the item) | Fix: removed; Favorite already pins items to the Favorites list | Found + fixed: 2026-12-07
[FIXED] BUG-VA5 | Vault | LOW | "Added" time 6 h off (SQLite UTC shown as local); lesson log date defaulted to the UTC date | Fix: parse as UTC; local date | Found + fixed: 2026-12-07
[FIXED] BUG-PT1 | Portal | HIGH | Quick Portal: Back, Forward, Reload and Open-in-browser had no handlers; address bar always showed the Teacher Portal URL; tab clicks replaced the tab styling | Fix: portals.js rewritten (wired once, webview navigation events update the bar, load errors shown) | Found + fixed: 2026-12-07
Checked OK (2026-12-07, restored screens): Vault add/save/favorite/view/decrypt with PIN/search (titles; contents are encrypted)/filters; Quick Portal both sites load; DIU Teachers Portal all 5 sections, attendance save, marks save (synced to ShadSync), course registration validation, stub sections say "available on the live DIU portal".
[FIXED] BUG-SS8 | Chat/ShadSync | MEDIUM | DASH: "Which CLO is weakest in ICE301?" → "Okay, here is what I found… (check the dashboard)" with no numbers | Fix: weak/lowest questions answered from the attainment data (no AI call); the fallback gives the course's real CLO/CO numbers | Found + fixed: 2026-12-07
[FIXED 2026-12-25 on fable/dec25, see the 2026-12-25 section] BUG-SY2 | Syllabus Doctor | LOW (accuracy, after the MVP) | Pasted CO "Design small applications using design patterns" reported aligned though no week covers design patterns (3 COs, 7 weeks, "0 gaps") | Found: 2026-12-07
[OPEN] BUG-EM5 | Email | MEDIUM | Gmail sign-in on this PC is expired (invalid_grant). If the Google OAuth app is in Testing mode, refresh tokens expire after 7 days | Needs Shad: reconnect; publish the OAuth app or reconnect on demo day | Found: 2026-12-07
[FIXED] DASH-1 | DASH | HIGH | Only the first chat message was ever routed to a module; later "save a note / remind me / find in vault" went to plain chat | Fixed: b0a7dae, tightened 9df8993 | 2026-12-07
[FIXED] DASH-2..4 | DASH | HIGH | Vault files not storable (a dropped file became a note), no open/delete by chat; "add class" by chat did nothing; DATA_DELETE answered "Deleted" without deleting; reminders were saved but never fired | Fixed: 3cfdfdc, 9df8993 | 2026-12-07
[FIXED] BUG-V2, BUG-RM1 | DASH | MEDIUM | Vault search read intent.raw; worded reminder dates crashed the save | Fixed: 3cfdfdc | 2026-12-07
[FIXED] DASH-5, BUG-E3, BUG-E1 | Email | HIGH | New-email alerts only with the assistant on, buttons only navigated, second email in 10 min dropped, overlapping polls announced twice | Fixed: eb3e231 (+ E1 flag 9df8993) | 2026-12-07
[FIXED] DASH-6 | DASH | HIGH | First chat message on Claude (my login) answered "AI is not available"; "which CLO is weakest" mid-chat went to cloud chat ("no data"); old reminders would flood at start; "Morrow to submit grades"; lesson log shown twice; decrypted vault files left in %TEMP%; vault files not moved with "Move Vault Here" | Fixed: 9df8993 | 2026-12-07
Checked OK: Schedule add/edit/lesson modals, ShadSync refresh/course switch/Manage Data types/BAETE export (0.5-1.6 s), Bloom's CLO paste on Claude 3.5 s, saved analysis Open, hero flow (Bloom's 1.0 s, import 0.26 s, explanation 17 s local, PDF 0.5 s), Change PIN modal, Add Rule (3 s), DASH chat on Claude 5.3 s. Not clicked (real keychain): Gmail sign-out, key restore/save, API keys, Google creds, portable toggle, DB import/export.

[FIXED] BUG-BL2 | Blooms/AI | MEDIUM | model-router isOllamaAvailable() reported Ollama down while it was running → Bloom's hybrid (and chat routing) silently skipped Ollama for 60 s. Cause: http.get {timeout:2000}, body never drained, no settled flag → the idle socket's timeout fired 2 s AFTER the 200 answer and overwrote "up" with "down". Repro: any call > 2 s after a check (4 of 9 live runs with a slow warm-up) | Fix: settle once + res.resume(). Test: blooms › BUG-BL2 (stubbed http.get). Live: 6/6 runs hybrid, incl. a 2.2 s warm-up | Found + fixed: 2026-11-22
[FIXED] BUG-BL3 | Blooms | HIGH (hero flow) | Uploaded paper with "Question-N:" labels: each question's text ended with the next label ("…programming. Question-2:"), and every question's max marks were dropped (marks: null) because [N marks] was stripped before splitting, so a per-question marks sheet could not be joined to the paper. Repro: Desktop demo ICE301 midterm paper | Fix: findMarkerStart walks back over -, :, . ; questionMarks() reads [N marks]/(N Marks)/[N] per main question before stripping (parts summed); mappings carry question_id/max_marks/question_marks; dropper re-feeds each question's marks. Tests: blooms › BUG-BL3 (5). Eval unchanged: split 99.2%, rules 85.4% | Found + fixed: 2026-11-27
[FIXED] BUG-BL4 | Blooms | HIGH (hero flow < 60 s) | Every uploaded PDF went through the MarkItDown converter first: 17-20 s per file even for a 2-page digital paper (first demo run in the app: 60 s for the Bloom step) | Fix: document-dropper reads the PDF text layer first (5-165 ms) and uses it when it has 100+ chars and 2+ questions; scans/odd layouts still go to MarkItDown/OCR; pdf-parse page footer "-- 1 of 1 --" stripped. Evidence: 6 PDFs (5 samples + demo), 141/141 questions identical to the MarkItDown path. Tests: blooms › upload text layer (2) | Found + fixed: 2026-11-27
[FIXED] BUG-BL5 | Blooms UI | LOW | Choosing the same file again in Bloom's did nothing (file input never cleared, no change event) | Fix: clear the input after reading | Found + fixed: 2026-11-27
[FIXED] BUG-LAB1 | Labs / AI | HIGH (demo) | No Labs flag existed: on every start the email monitor classified the Gmail inbox on the local model and Cortex sent a greeting request (fresh install: to the Anthropic API, credit error). During the first UI run of the hero flow the Bloom step waited behind email classification (61 s). Also a fresh DB was seeded with model_active=claude (API key) instead of claude-login | Fix: labs_enabled setting (default off) + FM_LABS=1; off = no email monitor, no Cortex startup/periodic calls, Email/Vault/Quick Portal/DIU Portal hidden from the nav; Settings > Labs toggle. 001 seed default claude-login (INSERT OR IGNORE: existing DBs keep their choice). Tests: labs (3) | Found + fixed: 2026-11-27
[FIXED] BUG-PJ1 | ShadSync import | HIGH (real data) | Importing a per-question midterm sheet into a course that already has CIA columns (e.g. real ICE415: Attendance, Quiz, MT...) deleted all of them and their marks; the preview only said "replaces its assessment marks". Same the other way round. Found in review the same day, never run on real data | Fix: layoutConflict() refuses an import whose layout differs from the course's existing columns; preview shows the columns at risk in red and blocks Import; same-layout re-import still replaces. Tests: paper-join › BUG-PJ1 (3) | Found + fixed: 2026-11-27

[FIXED] BUG-BL1 | Blooms | HIGH | blooms-engine.js low-confidence AI fallback: strict JSON.parse dropped malformed chunks (gemma4:e2b: 63/154 eval answers near-JSON, e.g. unclosed array), AND answers were merged from one flat list in order, so a failed chunk shifted the NEXT chunk's levels onto its questions (wrong levels shown as "Resolved by AI") | Fix: per-chunk merge keyed by question; parseChunkAnswers() aligns by clo_code or count, recovers "bloom_level" values from near-JSON only when exactly one per question, else leaves them low. Probe at product settings (4/chunk, maxTokens 512): 3/3 chunks complete (no truncation), 1/3 malformed | Fixed: 2026-11-21

[SUPERSEDED] BUG-020 | Blooms | (2026-10-29: hidden in dev because MarkItDown runs first; the real problem is the pdf-parse v2 API call → see X1 in STATUS.md §11)
  Original: pdf-parse 1.1.4 incompatible with pdfkit-generated PDFs — "bad XRef entry" error on any PDF created by pdfkit
  Priority: MEDIUM — sample PDFs cannot be created with pdfkit; real lecture PDFs from Word/Acrobat parse fine
  Root cause: pdf-parse bundles pdf.js v1.10.100 which rejects modern XRef stream format used by newer PDF writers
  Workaround: Use PDFs exported from Microsoft Word, Google Docs, or Adobe Acrobat for Bloom's testing
  Fix path: Upgrade pdf-parse to v2.x (ESM only — needs dynamic import wrapper) or switch to pdfjs-dist directly
  Found: 2026-04-08

[FIXED] BUG-019 | Vault | encryptField() / decryptField() called throughout app without the required key argument — "first argument must be string or Buffer, Received undefined" crash on any vault save
  Priority: CRITICAL — vault save broken for all content (NL + UI)
  Fix: Added APP_FIELD_KEY fallback in encryption.js — used when no key passed. Also added null-safe `plaintext ?? ''` guard.
  Note: Post-competition, derive this from PIN via PBKDF2.
  Fixed: 2026-04-06

[FIXED] BUG-018 | floating-chat.js | fc-file-remove button null crash — innerHTML injected button queried immediately without null guard
  Priority: CRITICAL — file attach would crash if element wasn't found
  Fix: Added null check: `const removeBtn = document.getElementById('fc-file-remove'); if (removeBtn) removeBtn.addEventListener(...)`
  Fixed: 2026-04-05

[FIXED] BUG-017 | floating-chat.js | extractPdfText had no try/catch — PDF.js errors propagated silently and crashed file handling
  Priority: MEDIUM — uploading a corrupt PDF would cause unhandled rejection
  Fix: Wrapped entire function in try/catch, throws a readable error
  Fixed: 2026-04-05

[FIXED] BUG-016 | chat.js | No sending guard — rapid Enter presses caused duplicate messages and corrupted sharedHistory
  Priority: MEDIUM — fast typists could double-submit and corrupt conversation context
  Fix: Added `isSending` flag, set true on entry, released in finally block
  Fixed: 2026-04-05

[FIXED] BUG-015 | module-router.js | VAULT_SAVE, VAULT_SEARCH, BLOOM_GENERATE still pointing to stub handlers after Sprints 2 & 3 completed
  Priority: HIGH — "save this link" / "search vault" / "generate bloom's" NL commands returned placeholder text instead of real actions
  Fix: Implemented handleVaultSave (Fuse.js search + DB insert), handleVaultSearch, handleBloomRedirect (navigate action)
  Fixed: 2026-04-05

[FIXED] BUG-014 | Email | Email sync fetched 50 emails sequentially (50 API calls) — extremely slow (30-60 seconds)
  Priority: HIGH — demo-breaking: email section appeared frozen during sync
  Fix: Reduced to 20 emails, switched sequential for loop to Promise.all in batches of 10 — 5-10x faster
  Fixed: 2026-04-05

[FIXED] BUG-013 | Email | No Gmail sign-out button — users could not disconnect their Gmail account
  Priority: MEDIUM — no way to switch accounts or revoke access from the UI
  Fix: Added email:signout IPC + preload exposure + "⏏ Sign out" button in email header (visible only when connected)
  Fixed: 2026-04-05

[FIXED] BUG-012 | ShadSync | CLO attainment numbers from engine did NOT match DUMMYDATA.md expected values
  Priority: CRITICAL — demo will fail if numbers don't match the memorised answers
  Fix: Option A — recalculated all numbers analytically from seed data using the engine formula.
       Updated DUMMYDATA.md and QA.md with verified values.
       CLO1: 66.3% | CLO2: 67.9% | CLO3: 64.4% | CLO4: 65.7%
       CO1: 67.1% | CO2: 64.9%
       PO1: 66.2% | PO2: 65.8% | PO3: 64.9% | PO5: 66.0%
       No CLO breaches cohort threshold; CLO3 is most at-risk (13/35 = 37.1% below 60%).
       Demo narrative updated: show CLO3 at-risk students instead of "failing CLO4".
       Top 3 students: Hossain (94%), Rahman (87%), Paul (87%).
       Final avg: 25.6/40. Attendance avg: 81.3%.
  Fixed: 2026-04-04

[FIXED] BUG-011 | Email | `googleapis` npm package missing from package.json — UnhandledPromiseRejection crash on every app launch
  Priority: CRITICAL — email module threw on require(), crashing the entire main process startup
  Fix: npm install googleapis --save
  Fixed: 2026-04-04

[FIXED] BUG-010 | ShadSync Main | saveStudent/saveClo/saveCo/savePo IPC handlers passed course CODE string directly as numeric course_id FK — FK violation on manual entry
  Priority: MEDIUM — manual student/CLO entry would throw DB error; demo path (seeded data) unaffected
  Fix: Added course code → numeric ID resolution in the shared mutation handler loop in main.js
  Fixed: 2026-04-04

[FIXED] BUG-009 | ShadSync UI | Course code stored as 'ice301' (lowercase) showed lowercase in dropdown; case-sensitive lookup in attainment IPC would fail if UI sent uppercase
  Priority: MEDIUM — cosmetically bad for demo; breaks manual entry after BUG-009 fix
  Fix: Normalized course code to uppercase in loadCourses() renderer; added case-insensitive resolveCourse() helper in main.js used by all shadsync IPC handlers
  Fixed: 2026-04-04

[FIXED] BUG-008 | ShadSync UI | BAETE PDF export showed literal `${courseSel.value}` and `${new Date().toLocaleDateString()}` instead of real values
  Priority: HIGH — every exported BAETE report had broken header (no course name, no date)
  Fix: Removed backslash escapes from template literal interpolations in exportBaete() in shadsync.js
  Fixed: 2026-04-04

[FIXED] BUG-007 | Local Vault | Missing IPC channels and broken Stashboard schema
  Priority: HIGH — Vault interactions (delete, favorite, location) were broken
  Fix: Added vault:delete, vault:favorite, vault:get-path IPCs. Wired drag/drop. Fixed migration schema.
  Fixed: 2026-04-04

[FIXED] BUG-001 | Native Modules | keytar installed successfully after VS Build Tools + Developer Mode
  Fix: Installed VS Build Tools 2022 + enabled Windows Developer Mode. keytar now available.
  Fixed: 2026-04-04

[OPEN] BUG-002 | Database | better-sqlite3-sqlcipher fails on Windows — MSBuild path construction bug
  Priority: MEDIUM — data still encrypted at field level (AES-256-GCM) via encryption.js
  Workaround: Using better-sqlite3 (plain SQLite) for Sprint 1. All sensitive fields encrypted in app layer.
  Full SQLCipher file-level encryption blocked by upstream package Windows bug.
  Fix path: Try @journeyapps/sqlcipher after Sprint 1, or wait for better-sqlite3-sqlcipher Windows fix.
  Found: 2026-04-04

[FIXED] BUG-003 | Schedule | schedule-manager.js getUpcomingClasses() called undefined local getSchedule()
  Priority: HIGH — silently crashed the 30-min OS notification loop on every tick
  Fix: Changed getSchedule(db) → queries.getSchedule(db) (the already-imported queries module)
  Fixed: 2026-04-04

[FIXED] BUG-004 | Main Process | main.js used db module export as raw Database object (.close, .name)
  Priority: CRITICAL — db.close() on window-all-closed would throw; db:export/import IPC handlers broken
  Fix: Renamed db → dbModule (the module), dbHandle (the raw Database). All IPC handlers updated.
        db:import no longer references deleted better-sqlite3-sqlcipher — uses dbModule.openDatabase().
  Fixed: 2026-04-04

[FIXED] BUG-005 | Schedule | schedule:save IPC sent course_code/name to schedule table which expects course_id FK
  Priority: HIGH — saving any class would fail with FK constraint or silently insert NULL course_id
  Fix: schedule:save IPC now upserts a course record first (by code), then saves the schedule entry with course_id.
  Fixed: 2026-04-04

[FIXED] BUG-006 | Schedule UI | Lesson log rendered a static placeholder, never fetched real data
  Priority: MEDIUM — lesson logs saved via the modal were invisible; course selector always empty
  Fix: renderLessonLog() now fetches via IPC per-course and renders real entries.
       setupLessonLog() populates #lesson-course from loaded _schedule, saves with real course_id.
  Fixed: 2026-04-04

---

## Fixed Bugs
Fixed bugs are marked [FIXED] in place above (2026-10-29 note: this section was never used).

---

## Known Limitations (Expected — Not Bugs)
These are deliberate MVP decisions. Do not attempt to fix them for competition.

- LIMIT-001 | WhisperFlow | Real-time streaming not implemented.
  Press-to-record only. Streaming is v1.5 roadmap. (See ADR-005)

- LIMIT-002 | IonCUDOS | Direct live sync/export to IonCUDOS platform not implemented.
  ShadSync is a standalone OBE engine. IonCUDOS export is roadmap v3.0.

- LIMIT-003 | Vault | Semantic embedding search not implemented.
  Fuse.js fuzzy search only for MVP. Embeddings are post-competition.

- LIMIT-004 | Email | Full email sending not implemented.
  Draft generation works. Sending requires opening email client. MVP scope only.

- LIMIT-005 | Mobile | No mobile app.
  Desktop only for competition. Mobile is v4.0 roadmap.

- LIMIT-006 | Multi-user | No multi-user or department-wide features.
  Single professor per installation. Multi-user is v2.5 roadmap.

- ~~LIMIT-007 | Local OSS Models | Ollama / LLaMA not integrated.~~
  OUTDATED (2026-10-29): Ollama (qwen2.5:3b-instruct) is integrated and is now the default.

## 2026-12-25 onward: production work on `fable/dec25` (Fable, office PC; plan in docs/PRODUCTION-PLAN.md; not in the RC1 build)
**Found by driving DASH inside the real app on the office PC (typed asks, the real Claude login, a throwaway profile), three runs on 2026-12-25. None of these was visible to the unit tests.**
- REPLY-INVOKE | HIGH | The model sometimes wrote a step as tool-call markup (`<invoke name="list_files">…`) instead of a `[DO:]` tag. The step was lost and the raw markup was shown in the bubble. FIXED (`hands/reply.js`, `hands/agent.js`): the first such call is read as the action it plainly is and goes through the same cards and guards; everything after it is dropped; markup is never shown or spoken; the next prompt reminds the model of the tag form. Seen fixed live (run 3).
- REFLEX-TYPED-HOLD | HIGH | A typed ask ending in a verb ("what does marks.csv … say") had that word held for "what comes next" and glued in front of the next ask ("say make a word document…"). FIXED (`reflex/index.js` heldVerb): a typed line is whole as sent; nothing of it is held and nothing is put in front of it. Speech is unchanged. Seen fixed live (run 3).
- DASH-DO | HIGH | "call my mother on her phone", "create a folder called Exams", "renew my library books": something asked to be DONE with a verb no rule knew was answered with steps for the person to follow themselves (the guide's answer in words). FIXED (`hands/route.js` doAsk, `index.js` routeAnswerCore): an order (a doing verb first, or the shape "word + my/the/a/me…", never a question, a how-to, a statement, a request for words or something said in passing) goes to the agent, which does it or says it cannot and offers to be taught. Not from the open room mic. An answer in words that begins "I can't…" (plain, or steps in words) now carries Teach me and Add to my list too. An ask the person has taught reaches the agent whatever its wording.
- SHIELD-SCREEN | HIGH (owner to confirm the default) | The screenshot rule of DASH-SHIELD ("any part of any student's name") held back a pizza search in Chrome, and with a class list of common names would hold most windows; the task then died on "That window shows student records". CHANGED (`src/main/dash2-shield.js` imageAllowed): a screen is held for a student ID, a student's name (whole, or two of its parts side by side), a roster, or a name part beside words about marks, attendance or a class. A lone first name or surname on an ordinary screen is not held; the words sent with the picture still carry placeholders. `studentShield: 'strict'` puts the first rule back. When a screenshot is held, the agent takes the step again without a picture (twice), so a task about another app can still open it. Stated in `docs/SECURITY-STATEMENT.md`.
- DASH-BENCH | TOOL | `node bench/dash-live.js [--source claude|local]` drives DASH in the real app through 21 asks (plain answers, PC facts, files, documents, privacy, the web, FacultyMind's own screens, things it cannot do), checks each outcome automatically, and writes `docs/DASH-BENCH.md` with times and routes for Claude and for the local model side by side. Its first run found the two faults below.
- DASH-FILES | HIGH | An ask about a file or folder on the PC was taken by FacultyMind's chat when it also held one of its words: "create a text file called todo.txt ... that says mark the quiz papers" became a Bloom's request, "what does class list.csv ... say" a timetable question, and DASH's overlay then showed nothing. FIXED in `src/main/dash2-app-router.js`: a file named by its extension, or one of the PC's own folders, is DASH's (the vault stays FacultyMind's). Also: handed an ask from another app, FacultyMind's window stayed behind it (Windows does not give focus to a program that is not in front); it is now raised for a moment and then focused. 3 tests in `tests/unit/dash2-app-router.test.js`.
- SWEEP-VIEW-SWITCH (open, with the screen-sweep agent) | HIGH | Switching screens depends on the `animationend` event (`renderer/js/app.js` showView). When FacultyMind's window is covered or minimised the animation never ends: the old screen stays and every second switch does nothing. Found by the benchmark ("open the schedule", "open syllabus doctor", "open my vault", "open settings" in a row).
- FOLDER-REDIRECT | HIGH (same family as EXPORT-DESKTOP) | "create a folder called X" made it in `C:\Users\<name>\Documents` and said "in Documents. Done." on a PC whose Documents is on another drive; the same happens wherever OneDrive keeps Documents and Desktop. DASH's file-name index read only `<home>\Documents`, `<home>\Desktop`…, so "open the budget file" found nothing kept in a moved folder. FIXED: file skills ask Windows where each named folder is (`learn/fileskills.js`), and the name index also reads the folders Windows really uses, listing nothing twice (`learn/names.js`, `index.js` movedUserFolders). 2 tests. Found in live run 4.
- DASH-KEPT | MEDIUM | Asked what a marks file says, DASH rightly would not read it out, then offered "Teach me" on that refusal. FIXED: a task that ended on something kept from the AI on purpose shows "kept on this PC" with OK only. A web question the shield would not send no longer suggests searching in the browser instead.

**Email, chat privacy, start-up and shutdown (audits of 2026-12-25; four parallel agents on their own branches, merged and re-tested here: full `npm test` 1440 tests, 0 failed). Tested with a fake Gmail and a fake Google sign-in only: NOTHING here has been run against a real Gmail account yet.**
- EMAIL-P3 | HIGH | "New mail" was whatever the list call returned: archiving three emails on the phone raised alerts, and the same mail could alert twice. FIXED: new mail comes from Gmail's history (falls back to the arrival date); an identical poll pushes nothing; the list is keyed, so it no longer jumps. `tests/unit/email-sync.test.js`, `email-list.test.js`. Quiet hours: not done.
- EMAIL-P2 | HIGH | A Gmail connection could fail silently (expired or revoked access, no send permission, offline). FIXED: sign-in returns to a page on 127.0.0.1 with a random port that says "Gmail connected"; without the send permission the app says reading works and sending is not allowed; offline shows a banner and keeps the list; revoked access gives one message and a Reconnect banner; signing out revokes the token at Google. `email-connection.test.js`. Owner: this sign-in suits a Desktop OAuth client, a Web-type client would fail; the Settings hint still says localhost:3000.
- EMAIL-P6 | MEDIUM | Outlook mail with curly quotes, calendar invites and forwarded .eml files were decoded wrongly. FIXED in a shared `email/email-text.js`. `email-mime.test.js`.
- EMAIL-P7 (first step) | MEDIUM | Load more (page token), unread dot, paperclip, absolute dates after 7 days.
- EMAIL-P4 | HIGH | "Draft / write / compose an email to ..." and "reply to <person> saying ..." answered with a stub that claimed a draft existed. FIXED: both give the real draft card with Send, or one question back ("Which Rahim?" when two contacts match). `email-compose.test.js`, `email-compose-ipc.test.js`.
- EMAIL-P5 | HIGH | Sending could go wrong quietly: a late send could swallow a newer draft, only the first of two Reply-To addresses got the reply, a reply to one's own sent mail went to oneself, a draft with a placeholder such as [date] could be sent. FIXED, with readable Gmail errors and an edit box under the draft card. `email-send-safety.test.js`. Not done: header folding (References and Subject are cut at 998 characters instead), Cc and reply-all.
- EMAIL-NEW-SUBJECT | HIGH | Every NEW email went out as "Re: <subject>". FIXED in `email-backend.js` (a message with no thread, parent or references keeps its subject). The `todo` test that recorded it now passes.
- EMAIL-P9 | MEDIUM | Email rules ("only show me emails from X today") were parsed by a model and often did nothing. FIXED: the sentences are read by code; no model call. `email-rules.test.js`.
- EMAIL-P8 | MEDIUM | The classifier's output is validated before use; one rule (`email/student-mail.js`) decides what student mail is, for drafting and filtering; the classifier backs off after failures. Partly open (D8): message bodies are still downloaded before the "should this be classified" question in `notifications.js`.
- Email, still open from the agents' notes: mid-conversation "draft an email ..." and rule sentences still go to the chat model (`main.js` ai:send `midChatCommand`); search dates are in UTC; `dash-actions.js` email:full shows a placeholder for HTML-only mail.
- PRIV-EMAIL-HISTORY | HIGH (privacy) | Email text shown in the chat was sent on to the cloud model as chat history on the next turn. FIXED: such turns are kept out of cloud history. `tests/integration/email-history-privacy.test.js`.
- PRIV-ATTACH | HIGH (privacy) | A spreadsheet or a student table attached in the chat could go to the cloud model. FIXED: a file that is a spreadsheet, a student table, or holds a student ID, a known student or a roll number is read by the local model only, or refused.
- PRIV-IMAGE | HIGH (privacy) | A picture in the chat went to the cloud model without a question. FIXED: a picture goes to a cloud model only after a yes for that picture (native question; "no" is the default).
- PRIV-AGGREGATES | MEDIUM (privacy) | Grade statistics were meant to be in the system prompt; the query behind them named a missing column, so neither model got them. FIXED: the query works, and cloud prompts leave the figures out.
- PRIV-PATTERNS | MEDIUM (privacy) | Email addresses, phone numbers and roll numbers now become placeholders in cloud requests (`pii-guard.js`, on in `sendCloud`).
- Privacy, what still gets through (stated in `docs/SECURITY-STATEMENT.md`): reply drafts for ordinary mail use the cloud model, and a student writing from a private Gmail with no recognised ID counts as ordinary; a file naming students who are not in the database, with no table header and no IDs; a picture after a yes; student count, classes per week and course names; unknown names, landlines with no "phone" word, postal addresses.
- SHELL-P9 | HIGH | Quitting made a model call (up to 30 s with Wi-Fi off, during which starting the app again did nothing). FIXED: quitting makes no model call, the wait is capped at 5 s, and a start during the cleanup opens the app once it ends. The crash log holds fixed text, channel names and error classes only, and is scrubbed of ID, email, key and quoted-text shapes. `shell-quit.test.js`, `app-log.test.js`.
- SHELL-P3 | HIGH | A damaged database was silently replaced by a new one (onboarding again, data apparently gone). FIXED: a recovery screen, backups (full copies, 7 kept, in `<userData>\backups`), "start fresh" keeps the damaged file; a missing custom data folder stops at the same screen. The check opens the file read-only, so the damaged file is never changed. `db-recovery.test.js`, `db-backups.test.js` and three more.
- SHELL-P4 | MEDIUM | A crashed or frozen window could not be got out of. FIXED: reload on a crash, a question after 5 s of freeze. `window-recovery.test.js`. Not checkable without a real window: how the native caption buttons sit over the HTML ones.

**Bloom's question-paper engine and Syllabus Doctor engine (audit of 2026-12-25; engine side only, the screen follows in BLOOM-UI).**
- BLOOM-P2, BLOOM-P3, BLOOM-P5, BLOOM-P8 (audit items D1 to D7, D11, D14, D15, D17, D19, P3, P5, P8) | HIGH | The upload path split a paper differently from the direct path (dev set: 59.8% of questions right against 99%), lost marks written as "(5)", "5x1=5" or "[2+3]", merged sections that restart their numbering, summed "Or" alternatives, ignored a level or CLO printed on the paper, and suggested a CLO by Bloom level before topic. FIXED in `blooms/document-dropper.js`, `blooms/clo-mapper-fast.js`, `shadsync/paper-join.js`: upload maps the questions the splitter found (no second split); printed levels and CLO tags are read and win, with `needs_confirm` and `suggested_level` when the wording disagrees; alternatives are one question for marks; the CLO suggestion is by shared topic words first. New fields on each mapping: `printed_level`, `printed_levels`, `printed_clo`, `level_source`, `suggested_level`, `needs_confirm`, `part_marks`, `alternative_group`, `alternative_option`, `section`, `bangla_only`. Eval (eval/REPORT.md, 25 Dec): question extraction 126/126 on the held-out papers through both paths, max marks right on 18/18 papers; level per question unchanged at 35/41 (85.4%, target 90%: NOT met; the teacher-labelled benchmark is still missing). Still open: D7 partly ("Demonstrate the ethical responsibilities ... with examples" is still refused), "X Or Y" with no part letters stays one question. 43 new tests in `tests/unit/blooms-upload.test.js`, `blooms-printed.test.js`, `blooms-rules.test.js`, `paper-join-topic.test.js`.
- BUG-SY2, S1 to S13 | HIGH | Syllabus Doctor compared each outcome with a window of weeks picked by its number and called it aligned when it could not tell; a DIU course profile DOCX gave no real topics without the converter; outcomes written by the AI were shown as the course's own; hard-coded "wrong domain" keyword lists flagged correct outcomes; a stored OpenRouter key took the profile to OpenRouter whatever provider was chosen (S12). FIXED in `blooms/syllabus-mapper.js` and the two prompt templates: every outcome is compared with every week by word and stem; statuses are ALIGNED, GAP, CHECK or NOT_EVALUATED (never "aligned" for something that was not checked); generated outcomes are labelled and not checked; OpenRouter only when it is the chosen provider. Gap types are NON_MEASURABLE_VERB, NOT_COVERED, LEVEL_MISMATCH (DOMAIN_MISMATCH is retired). Eval on invented profiles (eval/REPORT.md): held-out set precision 88.2%, recall 93.8% (before: 44% / 25%); dev 97.1% / 82.5%. Target 90% for both: NOT met.
- SYL-CERTAIN | MEDIUM | With the new coverage check the reference profile's CO1 ("...obtain the equations that characterize the performance of an Electric Circuit", known to be fine) was reported as "No week covers this outcome" because the plan never says "equations". FIXED: a NOT_COVERED finding carries `certainty`: "none" (nothing of the outcome is in any week: said firmly) or "part" (some of it is: said as "please check", status CHECK, not counted in `summary.firmGaps`, verdict MINOR_GAPS at most). On the held-out set the firm findings were right 7 of 7 and the "please check" ones 3 of 5; dev 8 of 9 and 12 of 12. `scripts/test-syllabus-mapper.js` expectations updated to the new names (its three gap checks pass). 3 tests.

- DASH-GUARD-CANON | HIGH (security) | DASH's file guard (`src/dash2/companion/src/hands/system.js` denyReason) resolved the path being touched to its real location but compared it with the home folder as it was handed over. Where the two spellings differ (a profile behind a junction, a moved profile, an 8.3 short name such as `C:\Users\LONGNA~1`), the refusals for app data and credentials, other users' folders and the main folders never fired: a test with such a home moved the Downloads folder. This was also the cause of the 5 `src/dash2/test` file-path tests that failed only on the office PC (its %TEMP% is in 8.3 form): the names were "paths: system folders…", "files: rename…", "files: delete…", "batch: a source or destination…" and "file_write refuses…". FIXED: every root is compared in both spellings (as given and as the disk has it); a case-only rename compares real paths; `open_path` / `reveal_file` also ask the file guard; the app's own "inside your home folder" check is a real containment test, not a prefix of the text (`C:\Users\sam2` passed for a profile at `C:\Users\sam`, and a link out of the profile was followed). 2 new tests (a junction as home; containment); `src/dash2/test` is 249 / 249 on the office PC with the short temp path and with the long one. Not seen live.

- EXPLAIN-DUP | MEDIUM (issue #6 item 5) | The weak-CLO explanation's "why" could end with "Actions: …" or repeat an action as a sentence, and the card and the BAETE PDF then showed the first action twice. FIXED in `shadsync/explain.js`: "why" is cleaned before the fact-check, so what is checked is what is shown; a made-up number is still refused wherever it stands. The prompt was NOT changed (it is the one the laptop runs measured, and no local model is at hand on the office PC). 2 tests in `tests/unit/explain.test.js`.
- DASH-SHIELD | HIGH (privacy; SECURITY-STATEMENT exceptions 1 and 2) | DASH's cloud calls skipped the PII guard. FIXED: `src/main/dash2-shield.js` puts every DASH call that leaves the PC through pii-guard (placeholders out, real values back on the laptop, streamed pieces included); a screenshot goes to a cloud model only when the text with it names no student and is not a roster; nothing is sent when the student list cannot be read. `read_file` never reads out a roster, a marks sheet or a file naming three or more students; a web question naming a student is not sent. Known limits are listed in `docs/SECURITY-STATEMENT.md` (after-RC1 section). 15 + 7 + 11 tests.
- DASH-OFFLINE-FAST | HIGH (KNOWN-LIMITATIONS "Offline and DASH") | With no network a DASH ask waited about 45 s for the Claude CLI to give up. FIXED: `src/modules/ai/online.js` (the OS flag, then a TCP connect with a 2.5 s limit, cached 30 s / 8 s); offline, the local model answers at once or DASH says the internet is not reachable. 9 tests. The typed-chat side (OFFLINE-1 in `model-router.js`) is still open.
- DASH-READS | HIGH | What an action brought back was cut to 160 characters before the model saw it (`hands/prompt.js` userTurn), so "what is in my Downloads folder" and every command's output were answered from the first line. Also, a task that only moved files was told "nothing on screen has changed, do something genuinely different" two steps in, because the screen is unchanged by a file action. FIXED: the latest read (a file, a page, the web, a command, a listing) is kept up to 7,000 characters with its line breaks, earlier ones 1,200, a failed step's reason 700; the "nothing changed" note only follows steps that acted on the screen. Tests in `src/dash2/test/agent-blind.test.js`.
- DASH-BLIND | FEATURE (speed, privacy) | Every step of every task took a screenshot and sent it to the model, also for tasks that never touch the screen. Now an ask that is not about what is on screen (`hands/route.js` looksFirst) starts without one; the agent looks as soon as it acts on the screen or asks to (`[DO:look]`), and a click, scroll or drag is never taken unseen. Off with `DASH_BLIND=0`. Not seen live.
- DASH-CANT, DASH-TEACH | FEATURE (issue #6 items 6 to 8) | A task DASH cannot do ends on one plain sentence with **Teach me** and **Add to my list** (`[CANT: …]` in the agent's reply; a reply that says it cannot is not also allowed to act). Teach me takes the person's next words as the steps, says them back, keeps them with the ask (`learn/howtos.js`), and they ride along the next time that kind of request comes (the same words, or at least two shared content words and 60% overlap). "what is on my list", "what did I teach you to do", "forget that". Both lists show in DASH → What DASH learned, each with Forget. A taught task still runs through the agent and its cards. Not seen live.
- DASH-TAINT | SECURITY | A page a task reads could tell the model to put what it read from a file or the clipboard into an address or a search. Once a task has read a file, the clipboard or a command's output, every action that sends words to the web (`open_url`, `web_search`, `web_fetch`, `web_answer`, `download`) shows exactly what would be sent on a card and waits for a yes (`hands/consent.js`).
- DASH-ASK | HIGH | A question that needs an action ("what is the weather in Dhaka", "what is in my Downloads", "how much battery is left") went to a model with no tools, which guessed or said it had no access. Now such a question goes to the agent by rule (`hands/route.js` toolAsk), and a plain answer can hand an ask over: its prompt says to reply with exactly `[NEED]` when the ask needs the internet, the person's files or the PC; that reply is never shown or spoken, and the agent takes the ask. Not seen live.
- DASH-TOOLS | FEATURE | Actions that need no screen, each planned once, shown on a card when it changes something, and undoable where that is possible: `web_answer` (one Claude Code run that has only the two web tools; measured 25 s on Haiku 5.5), `web_fetch`, `download` (no private addresses, no programs, never replaces a file), `volume`, `media`, `brightness`, `theme`, `open_settings`, `screenshot`, `system_info`, `power` (restart and shut down wait 30 s and can be called off), and `app`, which hands one request to FacultyMind and gets back only whether it was taken. The prompt names only the actions that loaded. Run for real on the office PC: every `system_info` item, a volume change and its undo, a theme switch and its undo. Not run for real: any power action; media keys beyond a no-op key. Not seen live inside the app.
- EXPORT-DESKTOP | HIGH (hero flow; **also in the RC1 build**) | Both PDF exports (`shadsync:export-pdf`, the BAETE report; `blooms:export-pdf`, the CLO mapping and Syllabus reports) wrote to `<home>\Desktop` by a fixed path and did not create it. Where Windows keeps the Desktop somewhere else (OneDrive "back up my Desktop", a redirected profile, another drive) that folder does not exist and the export failed with ENOENT, at the last step of the hero flow; the hidden print window was also left open. Reproduced on the office PC (Desktop at `D:\Documents\Desktop`). FIXED on `fable/dec25`: `src/utils/export-dir.js` asks the system for the real Desktop, falls back to Documents and then the home folder, and the reply carries `place`; the window is closed in every case. 9 tests (`tests/unit/export-desktop.test.js`), 3 of them through the real IPC handlers. **RC1 workaround, no rebuild:** on the demo laptop open `%USERPROFILE%\Desktop` in File Explorer; if it is not found, create a folder named `Desktop` in `C:\Users\<name>`. The two "✓ Saved to Desktop" button labels in `renderer/js/blooms.js` do not read `place` yet.

## 2026-12-11: Shad's afternoon live test (bugs/ folder: 4 photos + more bug.txt), fixed on `fable/dec11-bugs` (not yet verified live)
- ER1 | HIGH | "Filter out all the advertisement emails" → "Sorry, I couldn't understand that email rule" although the rules parsed it. Root cause: `rule-engine.js` called `db.prepare` on the database MODULE (exports only `getDb()`); every filter save threw, the catch fell to the AI parser. The 2026-12-09 tests passed because they injected a test database and never exercised the real wiring. FIXED (lazy `getDb()` everywhere in rule-engine; a test now opens the real database module and runs the filter with no database handed in).
- EF2 | MEDIUM | "Show me all the advertisement emails" CLEARED the filters ("show me all" read as "show all emails"). FIXED (a named category + show/list = "only those").
- EC1 | MEDIUM | "How many emails came to me today" answered with the latest email. FIXED (count by category of today's cached inbox; routed to EMAIL_FETCH, not the email memory).
- RM2 | HIGH | "Remind me thirty minutes before the class on Saturday" (ICE420 11:00) set the reminder for Sat 09:00. FIXED (class looked up in the timetable → 10:30; numbers as words; asks which class when two are on that day; "in thirty minutes" works).
- UI-SEL | LOW | Add Class "Day" dropdown opened as a white native list in dark mode. FIXED (`color-scheme: dark` on :root, `light` under the light theme). Shad reports more dark-mode spots: need screenshots of each.
- DH-LINK | MEDIUM | Voice "copy the video link" in Brave did nothing (left to the Hands model). FIXED (built-in DASH command copy_link: Ctrl+L, Ctrl+C, Esc; no model).
- EM7 | HIGH | "Can't send emails": no code path for a NEW email by chat/voice (only replies). FIXED (EMAIL_SEND: "send an email to X saying Y" → the same draft card with Send/Discard; an unknown name → DASH asks for the address TYPED; a spoken "rahim at gmail dot com" is read; student address/ID → local model only; DASH voice routes it to FacultyMind instead of driving Gmail in the browser).
- PLAY-1 | MEDIUM | Voice on YouTube: "play a random video" / "play any video" / "play the first video" showed "play pause" and did nothing: any sentence starting with "play" was the media-key rule. FIXED (play/pause/resume are the key only as a whole sentence; "play <a thing>" goes to Hands whole, even at three words; the router ignores a classifier "play_pause" on a longer sentence).
- ROUTINE-1 | FEATURE (Shad, 2026-12-11 evening, for the Dec 12 demo) | Schedule tab → **Import routine**: upload the department class routine (the "Class Routine" Google Sheet downloaded as PDF, Excel or CSV), answer "what is your teacher initial?" (the initials found are offered as chips), see your week, add it to the timetable (optionally replacing what is there). DONE: `src/modules/schedule/routine-import.js` (Excel keeps the grid incl. merged labs; a PDF is rebuilt from text positions because plain PDF text drops empty cells and would put every class in the wrong slot), IPC `schedule:routine-parse` / `schedule:routine-apply`. 19 tests on the REAL routine exports (tests/fixtures, public document: course codes, rooms, initials only): PDF and Excel give the same 114 classes; "DB" = the 10 classes read off the sheet by hand; reminders use the imported week ("30 minutes before my ICE2341 class on Saturday" → 09:20).
- SCH-DUP | MEDIUM | Schedule tab: `init()` ran on every click of the tab and re-added the Save / Add Class / Lesson listeners, so after N visits one Save stored the class N times. FIXED (listeners wired once). Found while adding ROUTINE-1; not seen live yet — check: open the Schedule tab three times, Add Class once → one card.
- TIME-FMT | FEATURE (Shad, 2026-12-11 evening) | Settings → Time format: class times as 12-hour (default, "1:10 PM", as on the DIU routine) or 24-hour, in the Schedule tab cards and the routine-import preview. Renderer-only (localStorage fm-time-format); the database keeps HH:MM; chat reminder texts still say 24-hour.
- SET-UI | UI (Shad, 2026-12-11 evening: "the settings menu is very unorganized") | Settings was one long border-separated list of 15 blocks. Now five sections (General · AI & keys · Data & security · Memory & rules · About) with a sticky section nav on the left that scrolls and highlights; each block is a card. Markup regrouped only: every control keeps its id, no JS behaviour changed. Not yet seen live; check at 1366-px laptop width.
- KB-PDF | HIGH (Shad, 2026-12-11 night: "Bloom's knowledge base can't read PDF, it needs an image") | Knowledge Base → Import took images only (OCR → CLO parser). FIXED: `src/modules/blooms/kb-import.js` turns a PDF (text layer page by page with pdfjs; a scan is rendered and OCR'd page by page), a DOCX or an image into text units; `clo-kb:import-images` runs the CLO parser once per unit (one page = one local-model call, so a long paper never overflows) and merges the questions per file; Scan Folder picks up .pdf/.docx too. 12 tests incl. a two-page paper through the real IPC.
- KB-COURSE | MEDIUM | Knowledge Base import read the course code from `kb-course-code`, an id that does not exist (the input is `kb-course-input`), so every imported question was saved under course UNKNOWN. FIXED (import, Scan Folder, Save). Found while fixing KB-PDF.
- KB-ROW | UI (Shad's photo bug 11-1, 2026-12-11) | "Review Parsed Questions": the checkbox sat alone in the middle of a huge empty row and the question text ran down the right edge one letter per line. Cause: the global `input { width: 100% }` rule stretched the checkbox across the flex row, leaving the text its one-character minimum. FIXED (checkbox 16 px, flex 0 0 auto; text overflow-wrap).
- VAULT-CLIP2 | MEDIUM (live 2026-12-11: "copy the video link" worked, then it could not save it in the vault) | "save it / that / the link / the video link in the vault" with nothing else named now takes the web link on the clipboard (a pronoun takes a link only, never plain text; sentences about a note / password / file still ask). A url the model echoed in words ("the youtube link") is ignored. 10 tests through module-router. Exact words Shad used are not known; if it still fails, log the sentence.
- EMAIL-CAT | MEDIUM (Shad, 2026-12-11 night: "not every Google email is OTP; have it see the content") | (1) the instant rule marked anything with "2-step / two-factor / security code" as OTP, so Google sign-in alerts were OTP; now an email is OTP at once only when it names a code AND shows the digits; account notices get no instant category. (2) The model classified from the snippet only (the list is headers + snippet); now the bodies of the messages being categorised are fetched (throttled, same path as email memory), capped at 900 chars each, local model only, not kept in the cache. (3) The prompt says: decide from the content, not the sender; sign-in alerts / "2-Step turned on" / password changed are not OTP. 7 tests incl. the background wiring. Not yet seen live.
- DEMO-BROWSER | HIGH (live 2026-12-11 night: "DASH couldn't open Brave / the browser") | The reflex layer's app list came only from the Start-menu scan (probe `apps.list`); a browser the scan missed, or a scan that failed, left nothing to open ("open brave" went to the thinking model and died). FIXED: `catalog.fallbackApps()` adds the browsers Windows registers in App Paths (Brave, Chrome, Edge, Firefox, Opera), File Explorer and Notepad as `exe:<path>` entries; a Start-menu entry of the same name still wins; a failed scan keeps the built-in list; the executor and Hands' launcher start `exe:` entries directly. 5 tests. Not seen live.
- DEMO-CORPUS | FEATURE (Shad, 2026-12-11 night: "train DASH with 1000+ commands so it understands no matter how I say it") | DASH routes by rules, so training = every way of saying each demo command, generated (core wordings × lead-ins × tails) and run through the REAL routing in two suites: `tests/unit/demo-corpus-fm.test.js` (16,320 sentences through dash2-app-router decide(): schedule, reminder, new email?, reply to the last email, save the link in the vault, what did I save) and `src/dash2/test/demo-corpus.test.js` (5,472 through the reflex rules + router: open Brave / the browser, YouTube, copy the link, File Explorer open/close, Google search, and "click the first video" left to Hands). Rules fixed to make them pass: lead-ins before a search ("hey dash search …" kept "hey dash" in the query), "take me to / navigate to / visit", "youtube open" word order, "find X on google", "file manager"; FacultyMind side: typo fixer turned "store" into "stored", "answer the last email", "reply to the last one", "send a reply to …", "remind me to check the emails" (was EMAIL_FETCH), "any class today", "read my schedule", "what emails came today", "anything new in my inbox", and every question about the vault ("what link have I saved", "which link did I save", "show my saved links") is a VAULT_SEARCH that lists the links, never a save. Also `tests/unit/vault-question.test.js`: copied link → "save the video link in the vault" → nine ways of asking → the YouTube link is listed with an Open button. Corpus: `tests/fixtures/demo-commands.js` (add a wording there when one fails live).
- DEMO-CAL | UI (Shad, 2026-12-11 night: "when I first start DASH let it calibrate my voice, under 3 minutes") | Voice calibration existed (say "calibrate my voice"; first-run offer after 90 s) with 40 generic lines. Now 24 lines (about two minutes), the Dec 12 demo lines and FacultyMind's own words first (`calibration.js DEMO`), the first-run offer after 30 s. Each line the engine mishears becomes a learned pair in heard-fixes, applied before routing. Not seen live.
- DICT-WINS | HIGH (live 2026-12-11 late: "how are you" said while holding Ctrl+Win was answered as a question instead of typed) | dictateDown() gave up whenever a talk press was still in flight (Ctrl is shared with the Ctrl+Alt talk key; also the open mic), and pttStart() declined silently while DASH was mid-read, so the words went out as a command. FIXED: the dictation key ends the talk press and takes over (what was said before it stays a command); dictation starts even during a read; a declined start now says so and logs why. Cause not reproducible here (no probe); the route log line "dictate key: ..." tells which path it was if it happens again.
- REMINDER-SPOKEN | HIGH (bug 11-2 photo, 2026-12-11) | "Remind me at 3 a. m. to submit the marks" asked "when?"; "remind me at three AM today ..." was set for 09:00 titled "At three AM to submit the marks". Whisper writes "3 a. m.", "three AM", "10 o'clock"; "at four" has no marker. FIXED in entity-fixups: normTimeWords() (a. m./p.m. → am/pm, hour words → digits, o'clock, half past, quarter to/past), a bare "at N" (1–6 afternoon, 7–11 morning, "tonight at 8" → 20:00), and the reminder text loses the time words. 16 tests incl. the photo's sentence through the handler (tasks row at 03:00, title "Submit the marks").
- QA-DEC11 | final pre-demo review of everything on fable/dec11-bugs (two independent reviews, each finding reproduced before the fix). No demo blocker. FIXED over-matches introduced that day: a bare "at N" hour read from "look at 3 papers" / "by 15 december" / "one by one"; spoken durations left in the reminder title; vault questions taking course-data sentences ("have I saved the marks"); SCHEDULE_QUERY too wide ("my day was bad", "are there any students failing my class"); EMAIL_SEND taking "email from the dean about ..." (a search) and "send me the latest email"; "open the payment email" installing a standing filter; a lettered room "(KT-304)" read as a second course in the routine import; DASH: any sentence ending in "open" launched an app ("is brave open", "keep notepad open"), "visit the camera shop" opened Camera, "get me the address of ..." fired copy-link, the wrong "I did not catch that" flash when dictation takes over, search queries keeping "on google please"; calibration: demo lines always first and "stop" is no longer a line. UI: radios / checkboxes stretched by the global input rule in Settings (time format) and the routine modal; routine modal width; "image" wording in the Knowledge Base. Tests: tests/unit/qa-dec11.test.js (6). KNOWN, not changed: Import routine has "replace my timetable" ticked by default when classes exist; "remind me at 12 tonight" gives noon; an evening slot "7:30-9:00" is not parsed; taking over a talk press with Ctrl+Win drops the words of that talk press (let the reply start first).
- VAULT-DROP | HIGH (live 2026-12-12: "dragged files onto the Vault, nothing happened") | The app-wide smart drop overlay (`global-drop-overlay`, z-index 9999, app.js setupGlobalDropZone) appeared on dragenter and covered the Vault, so the Vault's own drop handler never ran; the smart drop sent only the first file to smart route. FIXED: the smart drop stands aside while the Vault view is open; the Vault saves every dropped file (encrypted). 2 tests (tests/unit/vault-drop.test.js) run the real handlers of both files. Not yet seen live.
- VAULT-TEXT | FEATURE (Shad, 2026-12-12: "make file contents searchable word by word") | Vault search matched a file by its name only. Now `vault/vault-text.js` reads the words inside a file in memory (PDF/DOCX/images through kb-import incl. OCR, xlsx/xls/ods, pptx, txt/md/csv/json/…), right after the save in the background, and keeps them encrypted in the file's content_enc JSON (`text`; no schema change; fileMeta leaves it out). Chat/DASH vault search and the Vault search box (new IPC `vault:search-text`) match every query word as a word start inside files and notes, after the title matches, with a snippet of where. Files saved BEFORE this change are not indexed (re-indexing touches real data: Working Rule 2); delete and drop them again. 10 tests (tests/unit/vault-text.test.js). The 15 demo files all give text (images by OCR in 1–4 s). Not yet seen live.
- OPEN | VAULT-SEARCH-TYPE (live 2026-12-12) | Vault search overlay opens but typed letters do not appear. Not reproduced: the real index.html + vault.js in a stubbed window takes typing fine, so the cause is outside the renderer search code. Need the DevTools console from the live app.
- OPEN | DASH behaviour asks (Shad, 2026-12-11): when a word is not understood → ask or offer choices; when a task cannot be done → say so and offer "teach me" / add to a to-do list; memories (email, task, answer, teaching, how-to). Design items, tracked in GitHub issue #6; need live voice testing, not a blind fix the night before the demo.
- OPEN | Voice: paste after a copy said "I couldn't see your screen" then "the link was not copied" (Hands on Google). Re-test after DH-LINK; if it persists, log the exact words.

## 2026-12-09: found by code audit, fixed the same day (not yet verified live)
- EF1 | Email rules did nothing | `email_rules` rows were saved but `getActiveRules`/`isVip` were never called, yet the reply said "rule saved". "no advertisements today" was not recognised. FIXED ca6ec01 (rules parser, applied to list + alerts + banner).
- EM5 | Email draft said "loaded into the Email generator" but nothing listened to `open_email`; no send code existed. FIXED af8eaa7/a1b8f0d (draft + Send button / spoken send; only while a draft is pending).
- EM6 | No email search (fetchEmails fixed to the last 20 inbox mails). FIXED 59e000d.
- FS1 | No "create a text file in a folder" action; typed "create a file bla.txt" made a vault note. FIXED 27f47ac (file_write + card + undo).
- FS2 | Attachments could only go to a Save dialog / vault by button. FIXED 27f47ac ("save the attachment to Documents/Lab", card first).
- CR1 | Typed "open google.com" became VAULT_SEARCH; "move report.pdf to Documents" became chat. FIXED 60b1a50.
- OPEN | Student-word check (isStudentDataText: marks, result, final...) forces many replies to the local model; if Ollama is off the reply is a code template. Shad to decide.
- OPEN | Email memory keeps sender/recipient addresses (and FTS over them) in plaintext; may include student IDs. Shad to decide.
- OPEN | Hands (screen) path sends screenshots/page text to Claude with no redaction (Shad: his call later).
