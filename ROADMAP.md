# FacultyMind — Roadmap

Deadline: **International AI Builders Congress, Dec 26 2026 (DIU).** Direction and
working rules: [.claude/CLAUDE.md](.claude/CLAUDE.md) · Definition of done:
[QUALITY.md](QUALITY.md) · Bug IDs: [STATUS.md](STATUS.md) §5, §6, §11.

## NEXT UP (updated end of every session)

**2026-12-25, evening (Fable, office PC, branch `fable/dec25`; the congress build is still the tag `v1.0.0-rc1`).** One long session on the owner's asks of today: production level for the whole product, Claude as the default with the local model as backup and numbers for both, a dark-first look. What was done, measured and decided is in [docs/PRODUCTION-PLAN.md](docs/PRODUCTION-PLAN.md); every item is in `.claude/BUGLOG.md` ("2026-12-25 onward"); the timeline is GitHub issue #8.
- [x] DASH as an agent (acts without the screen, on another program's window, and on FacultyMind itself; "I cannot" leads to Teach me), its privacy shield, offline answer. Driven in the real app: `node bench/dash-live.js` → `docs/DASH-BENCH.md`.
- [x] Bloom's question-paper engine and Syllabus Doctor engine rewritten against the 25 Dec audits, with their screens and exports; BUG-SY2 closed. `npm run eval`: question extraction 126/126, Bloom's rules 35/41 (85.4%, target 90%: not met), Syllabus gaps 88.2% precision / 93.8% recall (target 90%: not met).
- [x] The hero flow with the demo files gives the rehearsed numbers again and is pinned by `tests/integration/hero-demo.test.js` (compared with `v1.0.0-rc1`: no difference). Run by the screen in the real app on the office PC: upload → result → marks import → attainment → explanation, no page errors.
- [x] Email (sync, connection, decoding, drafting, sending, rules, headers), chat privacy, start-up / shutdown / database recovery, every other screen crawled (`tests/ui/crawl.js`), the first pass of the redesign (`src/renderer/styles/design.css`).
- [x] `npm run compare` → `docs/AI-COMPARISON.md`: the Claude half measured (151 calls).
- [x] Later the same evening: Claude first, local as backup, for the unsure Bloom's questions (AI-ROUTE, measured as shipped: held-out 23/23 against 17/23; `FM_BLOOMS_CLOUD_PASS=0` switches it off); typed chat answers at once offline (OFFLINE-1); Gmail sign-in back on the rehearsed build's address with a free port as fallback (EMAIL-REDIRECT); the hero phrases typed in the app's own chat (SHELL-P6); no emoji as icons in anything the renderer writes (RENDERER-3); the faults seen in the real app on the way (HERO-TABLE, PORTAL-EMPTY, BADGE-GAP, EXPORT-LABEL, FLOAT-INPUT, CLO-WEIGHT). Last head verified in a clean checkout: `npm test` 1655 tests, 0 failed, 1 skipped; DASH suite 381/381; crawl 133 controls, 0 faults.
- [ ] **Second PC, in this order** (the numbered list at the end of docs/PRODUCTION-PLAN.md): `npm ci && npm test`, the DASH suite, `node bench/dash-live.js` (and `--source local`), `npm run compare -- --only local`, `npm run laptop-check:full`, then the hand checks. **Email has never met a real Gmail account: that check comes before anything else is believed about it.**
- [ ] **Owner decisions:** which build is shown on the 26th (RC1 is rehearsed; `fable/dec25` is not); the default strictness of DASH's screenshot shield; whether "Claude first" for the unsure Bloom's questions stays on for the stage (offline behaviour is unchanged either way); the commit identity this PC writes (name and office address) before the repository is public again.
- [ ] After the 26th: a teacher-labelled Bloom's benchmark (nothing can be claimed about real papers without it); Cc and reply-all, quiet hours, threads; typed chat falling back to the local model when Claude fails while the internet is up (OFFLINE-1 covers no internet); a Settings control for the Bloom's check by Claude; the five email-card button labels the main process still writes with an emoji; the order rule of SHELL-P6 for DASH's own box; DASH offering choices when unsure; code signing and an Electron upgrade.

**2026-12-25 (Claude, home PC).** Everything pushed so work can continue on another machine: start with [docs/HANDOVER-2026-12-25.md](docs/HANDOVER-2026-12-25.md). New code goes on `fable/dec25`; the congress build stays `v1.0.0-rc1`.
- [x] Installer hash re-checked; the copy installed on the home PC has the same app code as RC1 (its features were not tested).
- [ ] Competition laptop install + timing, two rehearsals, backup video, printing: still open.

**2026-12-23 (Claude, home PC).** Demo kit only, no `src` change, so the RC1 tag and hash still match.
- [x] Slide + poster (PNG/PDF re-rendered): Bloom's 67.7% real / 85.4% synthetic added; privacy bullets now state the DASH redaction exception (also in showreel). Scripts: privacy answers matched to SECURITY-STATEMENT, stale branch/`npm run dev` steps now use the installed RC1, DEMO-SCRIPT (the 5:00 one) figures updated.
- [x] D4: tagline is now "The whole accreditation flow runs offline". D1: stage stays on Claude (my login). D15: slot and poster size not known.
- [x] Numbers (supervisor asked): `docs/RESULTS.md`, `demo-kit/results-slide.*`, fresh bench + 5/5 hero runs on the dev PC, `docs/MANUAL-TIMING-SHEET.md`.
- [ ] Shad: time the job by hand with the stopwatch sheet (the only way to back "takes days").

**2026-12-22 (Claude, home PC; plan step "Tue 22: build of record").** RC1 built and documented; local checks done; everything else needs Shad, the laptop or a second machine. Nothing pushed (origin still at f76bb4a; tag and 3 doc commits are local).
- [x] `npm test` run twice on Windows: 1094 tests, 1093 pass, 0 fail, 1 skip, 0 todo (E10 for the suite). `src/dash2/test`: 247/247 (the 5 "known" file-path failures did not appear on this PC). PII tests 27/27 (run under Electron, `ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron.exe --test ...`; plain node fails 6).
- [x] `npm run eval`: ShadSync 100% (n=63), marks import 100% (n=858), question extraction 99.2% (n=126), Bloom's rules 85.4% (n=41) FAIL vs 90%, unchanged. Hybrid / intent / explanation rows not re-run (need Ollama). `eval/REPORT.md` + `eval/results.json` modified (timestamps only), UNCOMMITTED.
- [x] RC1 installer: `npm run build:win` from f76bb4a, `build/FacultyMind-Setup-1.0.0.exe`, 361,746,254 bytes, SHA-256 `c1f4329da6fa66855b45980d5dddc490d471a2149e51005c42d40af320ec7059`, unsigned. Tag `v1.0.0-rc1` (annotated, on f76bb4a). NOT installed or run anywhere yet.
- [x] Docs committed: `docs/RELEASE-NOTES.md` (43f2a8c), `docs/SECURITY-STATEMENT.md` + `docs/KNOWN-LIMITATIONS.md` (d657e36, 07affd7).
- [x] Security checks: no keys in git, root `.env` git-ignored (NOT deleted: Rule 3 needs Google creds confirmed in keychain first), renderer isolation on, DevTools off when packaged, http:// only localhost. `npm audit --omit=dev`: 14 findings (10 high), fix = breaking downgrade of @xenova/transformers, left as is. DASH `sendStats: true` flag is a leftover (stats.js/channel.js not in repo, nothing sends): set false after Dec 26.
- [ ] **Still open, in plan order (all need Shad / laptop / second PC):**
  1. Clean-machine install of the RC1 file (second PC or fresh Windows user): offline first launch, PIN, demo course, hero flow with `Desktop\demo` files, BAETE PDF, DASH smoke list (push-to-talk, Ctrl+Win dictation, "open the browser", "copy the link"), Ctrl+Shift+I does nothing (E13, E14).
  2. Install on the competition laptop; Ollama + `qwen2.5:3b-instruct`; voice models pre-downloaded; write laptop model/RAM/Windows build into RELEASE-NOTES; `npm run laptop-check:full`; hero flow < 60 s, 5 of 5 (E1, E17).
  3. Live checks: issue #7 items 1-21, #5, #3 (E12). Failed ones become fable-task issues or are cut from the demo.
  4. Dress rehearsal 1 and 2 (E19), timed against the 5:00 script, Wi-Fi off; backup video on laptop + USB (E20) (Wed 23).
  5. Poster/slides final: put 85.4% synthetic / 67.7% real Bloom's on the slide, never "90%"; no pilot result exists, so say so (E5-fallback, E16). `docs/PILOT-RESULTS.md` not written.
  6. Thu 24 buffer + print; Fri 25 laptop prep (Windows updates paused, Gmail reconnect BUG-EM5, old BAETE PDFs deleted, hotspot, USB), no code.
- [ ] **Shad decisions still open:** D1 stage config (Local AI vs "Claude (my login)"; rec: Local AI only if both rehearsals pass on it), D4 DASH privacy exceptions (fix or state), D5 Gmail OAuth reconnect on 25 Dec, D10 fast-forward public `main` to the tag (outward-facing: ask first), D15 poster format / slot length from the organisers. Also: push the 3 local doc commits + tag?
- [ ] Known open bugs: BUG-SY2, BUG-EM5, VAULT-SEARCH-TYPE (needs DevTools console from live app), offline DASH (Claude 45 s timeout, no qwen fallback), voice "show weak CLOs" misheard, privacy exceptions in the SECURITY-STATEMENT. Untracked files left alone: `UI Suggestion/`, capstone/guide docs under `docs/`.

**2026-12-14 (Claude, cloud workspace; plan step "Sun 13 / Mon 14" of docs/ROADMAP-DEC26.md).** Merged into `audit/tests-and-benchmarks`, in the planned order: `fable/todo-bugs` (#5) → `fable/demo-files` → `fable/dec11-bugs` (#7, incl. VAULT-DROP and VAULT-TEXT of 12 Dec). Code merged without conflicts (main.js, module-router.js, email-backend.js auto-merged); only ROADMAP.md / STATUS.md conflicted, both sides kept. Tests on Linux (Electron 32.3.3 as Node): `npm test` 1088 tests, 1083 pass, **0 todo**, 4 fail, run twice with the same result; the 4 are Linux-only (Windows case-insensitive paths ×2 in attachment-save, win-ocr, one claude-pool timing test) and fail identically on f51374b. `src/dash2/test`: 247 tests, 224 pass, 19 fail + 3 cancelled, all Windows-only (PowerShell, Recycle Bin, Windows paths) and identical on f51374b. **Not done here (needs the home PC):** `npm test` + `src/dash2/test` on Windows, the live checks of #7 (1–21), #5 and #3, and the demo-result line in #2.
- [ ] Home PC: `git pull origin audit/tests-and-benchmarks`, `npm test` (expect 0 fail), `node --test src/dash2/test/` (expect only the 5 known file-path tests), then the live checks.
- [ ] Tue 15 Dec: RC1 installer + clean-machine install (ROADMAP-DEC26 §4.3).

**2026-12-11 (Fable, office PC; tasks go through GitHub Issues labelled `fable-task`).** Branches for the home PC to merge: `fable/docs-drift` (#4, docs only) and `fable/todo-bugs` (all 10 `todo` bugs fixed: A1, A2, B9, MR1, MR2, SY1, C1, B12, HARDEN-1, HARDEN-2, plus BL12 text-file uploads and B10 model IDs; `npm test` 984 / 983 pass / 0 fail / 0 todo on a PC without Ollama or converter.exe). Open for Dec 12: #2 demo rehearsal, #3 live test. Decision pending with Shad: privacy-claim wording (narrow) vs DASH local-only on student data (code).
- [x] Green suite on any machine: the 4 `S2` failures were the syllabus step's text/plain upload needing MarkItDown (BL12), not Ollama.
- [ ] After the demo, towards production: background model load at app start; shorter explanation output; Bloom's 67.7% → 90% needs Shad's ~50 hand-labelled real questions first; live-test findings from #2/#3.
**2026-12-11 (afternoon, office PC): Shad's live-test bugs fixed on branch `fable/dec11-bugs` (NOT merged; demo build stays f51374b).** 7 fixes, 28 new tests; npm test and src/dash2/test green except 5 pre-existing DASH file-path tests that also fail on the untouched base on this PC. Details: .claude/BUGLOG.md (2026-12-11) and GitHub issue #7.
- [x] ER1 email filter never saved (rule-engine used the db module as a connection) · EF2 "show me the ad emails" cleared filters · EC1 "how many emails today" · RM2 "30 minutes before the class on Saturday" → 09:00 · UI-SEL white dropdown in dark mode · DH-LINK "copy the video link" by voice · EM7 send a NEW email by chat/voice, address typed when unknown.
- [ ] **Shad, after the demo:** merge order `fable/todo-bugs` (#5) → `fable/demo-files` → `fable/dec11-bugs`; then live-check: "Filter out all the advertisement emails", "Show me all the advertisement emails", "How many emails came to me today", "Remind me thirty minutes before the class on Saturday", Add Class → Day dropdown, voice "copy the link" in Brave, "send an email to the dean about the lab budget" → type the address → Send.
- [x] **ROUTINE-1 (evening, same branch):** Schedule → Import routine: the department routine (PDF / Excel / CSV) → "what is your initial?" → your week in the timetable. 19 tests on the real Fall-2026 exports (PDF = Excel = 114 classes; DB = 10). Also SCH-DUP (Save listeners stacked on every tab visit). Live check: Schedule → Import routine → the routine PDF or .xlsx → type DB (or click the chip) → Show my week → Add; then Add Class once after visiting the tab three times → one card.
- [x] **Night, same branch (Shad's four reports):** KB-PDF (Bloom's Knowledge Base imports question papers as PDF / DOCX, page by page) + KB-COURSE (course code was always UNKNOWN) + KB-ROW (bug 11-1 photo: review row layout) · VAULT-CLIP2 ("save it in the vault" after "copy the video link") · EMAIL-CAT (OTP needs a code; the model reads the fetched body; prompt decides by content, not sender). Live checks: Bloom's → Knowledge Base → course code → a question-paper PDF → Parse → rows readable with a small checkbox → Save → records under that course; voice "copy the video link" then "save it in the vault"; Email Intel → a Google security alert is not OTP.
- [x] **Later that night (Shad: DASH couldn't open Brave; "save the video link in the vault" still asked; "train it with 1000+ commands"; calibrate my voice at first start):** DEMO-BROWSER (built-in browser / File Explorer / Notepad entries when the Start-menu scan misses them), DEMO-CORPUS (16,320 + 5,472 generated sentences of the Dec 12 demo commands through the real routing, both suites green; rules fixed where they failed), DEMO-CAL (24 demo lines, offered 30 s after the first start). Live checks are issue #7 items 17–19.
- [x] **Late night (Shad's voice run went well; bug 11-2):** DICT-WINS (Ctrl+Win dictation takes over from a talk press; never silently declined) · REMINDER-SPOKEN ("3 a. m.", "three AM", "at four", "10 o'clock" set the right time; the reminder text is clean). Live checks: issue #7 items 20–21.
- [x] **Final QA + demo kit (11 Dec, last commit of the night):** QA-DEC11 fixes (BUGLOG). `demo-kit/`: poster-ipad (html / png / pdf), features-slide (html / png / pdf), pitch-and-demo (md / docx). **The two-week plan to 26 Dec is [docs/ROADMAP-DEC26.md](docs/ROADMAP-DEC26.md)** (exit criteria, workstreams, day-by-day, risks, decisions, cut list).
- [ ] Dark mode: Shad to send one screenshot per broken spot ("tons" reported; only the dropdown was in the photos).
- [ ] DASH behaviour (issue #6, post-demo): clarify when unsure (offer choices), "I can't do that yet — teach me / add to my to-do", memory kinds. Needs live voice tests.

**2026-12-09 (evening): the 5 live-feedback fixes are DONE and merged.** main fa8c1bb, npm test 970 / 0 fail / 10 todo, src/dash2/test 215 / 0 fail. Nothing running; worktrees removed.
- [x] EMAIL-FOCUS (1ebb199, 207af66): one shared current-email focus for voice + typed ("open the email from X" -> "reply to it" uses THAT email; "reply to the second one"; asks "Which email?" instead of guessing; alerts no longer steal "it").
- [x] DICTATION-DUP (3babfff, e5382fd): Ctrl+Win typed lines twice because hands.ps1 keys.text retyped after an unconfirmed paste (chat boxes/Electron/web fields). Dictation now sends noRetype; also fixed dictation mode lost when a new press came during the previous paste. Likely cause from code reading, NOT seen live. Quit and restart FacultyMind fully (the hands sidecar keeps running); rebuild the installer for resources/win/hands.ps1.
- [x] DASH-IDENTITY (f5e6ca4): one identity block (~150 tokens) in every prompt; user = Shihan Fardin (seeded memory, editable), spoken "Sheehaan Fardeen" (TTS-only respelling in src/dash2/companion/src/identity.js SPOKEN table), STT variants normalise.
- [x] DASH-FRONT (d9e1da4): opened apps are brought to the front (poll + AttachThreadInput/Alt-tap recipe in hands.ps1, win/front.js); "bring up / switch to / where is X window" focus an open window; "open FacultyMind" focuses the main window. resources/win/hands.ps1 kept identical to the source copy (a test checks it).
- [x] GUIDE-OFF (0eedb04): Guide/pointing/tour gated by src/dash2/companion/src/features.js GUIDE_ENABLED=false (code kept). "where is the X icon / guide me" answer in words. Hands' own marker is still drawn (say if that must go too).
- [x] Reply AI (fa8c1bb): ordinary mail may use Claude; only a real student ID/name (pii-guard.hasStudentIdentifier) or @s.diu.edu.bd keeps a draft local.
- [x] Bug fixed on the way: learn/names.js vocabulary used a freshness-weighted score < 2 for "used at least twice" (flaky test + names used twice dropped) -> counts uses (5a941c2).
- [ ] **NEXT: live test with Shad** (start `npm run dev`, real profile): Gmail reconnect (send needs gmail.send consent) -> his test list below (email filters, search, open-from-X then reply, send to himself, file/vault commands, attachment to folder) + mic test + dictation (Ctrl+Win in a chat box: lines once?) + "bring up Chrome" + name pronunciation (listen once; adjust SPOKEN if off).
- [ ] Shad's earlier message ended with "and ..." (cut off): ask again what he wanted to add.
- [ ] Shad decisions already made: addresses stay readable; email memory stays OFF until he turns it on.
- [ ] After the MVP: qwen LoRA fine-tune (hand-label 50 real questions first), OpenCode free-model tier, other keys.text callers still retype (make noRetype the default? product decision), mic-start race in renderer.js startMic.

**2026-12-09: W7 done + Email/Vault/file commands built (Shad: "competition wants a full working product").** npm test 934 / 0 fail / 10 todo; src/dash2/test 179 / 0 fail.
- [x] W7 DASH describes itself as FacultyMind's assistant (5a304bf, 3b36833).
- [x] EMAIL-FILTER (ca6ec01): "only student mails today" / "no advertisements today" / "show all emails" really filter list + alerts (rules, no model); banner + Show all on the Email screen. Before, the saved rule was never read.
- [x] CHAT-ROUTE (60b1a50): typed "open google.com", "move report.pdf to Documents", "find lab3.pdf on my pc" go to DASH Hands/file skills; vault phrases stay vault.
- [x] EMAIL-SEARCH (59e000d): "find the email from Rahim", "emails from the dean this week", Bangla-English; Gmail q built by rules (no operator injection).
- [x] FILE-OPS (27f47ac): file_write (create bla.txt, approval card, undo) + "save the attachment to Documents/Lab" (card with full path, Save to folder button).
- [x] EMAIL-REPLY (af8eaa7, a1b8f0d): reply reads the real email, draft with [Send] [Edit by voice] [Discard]; spoken/typed "send" only while a draft is pending; dictation rewrites the draft. Student-looking mail is drafted by the LOCAL model only (needs Ollama).
- [x] EMAIL-MEMORY (a50c5e6, 234ee50, merged 4803815): migration 009 (tables only), encrypted subject/snippet/body, TF-IDF search in memory, insights (priority senders, reply style). **OFF by default until Shad turns it on** (Working Rule 2). Migration run on a COPY of the real DB: 34 -> 40 tables, no existing row count changed, integrity ok.
- [ ] **Shad decisions:** (1) memory: keep sender/recipient addresses readable in the DB (recommended) or encrypt them; (2) loosen the student-word check so replies to non-student mail use Claude; (3) turn email memory on in Settings.
- [ ] Live test with Shad: Gmail send (needs a Gmail sign-in with the gmail.send scope), mic test, vault/file list, then his phrases below.
- [ ] After the MVP: fine-tune qwen for Bloom/intent (LoRA on synthetic data; hand-label 50 real questions first, the Claude-made answer key is not blind); OpenCode free models as a tier between Claude and Gemini (only DeepSeek V4.1 Flash Free and Hy4 Flash Free are zero-retention, and they need the opencode CLI); qwen3.5:9b does not fit an 8 GB RAM laptop.


**2026-12-08 (day): PAUSED by Shad ("pause everything"). Resume here.**
- [x] W6 offline fallback (4944f3d, 43628eb, 537ac15): Claude first → FacultyMind's qwen; screenshots only to a vision model; ask once (native "DASH" dialog) for qwen3-vl:4b, "no" remembered; Ollama on demand, stopped at quit if DASH started it; signed installer only; 1 Claude spare on 8 GB.
- [x] Opus QA done; fixes by W8 (132f629 packaging + build check, 87dbe67 DevTools, 9f1c0ae + 61c7b9b permissions, 8c81568 cloud-call scan, 1452d45 nits) and W7 (b0ebfa2 toasts, ab2e72e "Claude (my login)", 8594326 + 811acf3 knot idle CPU 4.2% → ~1.8% of a core).
- [x] Shad (Dec 8): native DASH dialog; stop Ollama on quit; don't hide FacultyMind from screenshots; keep shortcuts; keep Parakeet auto-download; OpenWhispr credit OK (029b031).
- [ ] **Uncommitted W7 WIP**: DASH describes itself as FacultyMind's assistant (companion/index.js APP_GUIDE + 4 prompt files + guard test in dash2-naming.test.js, 1 hit left → npm test 1 fail). Finish, test, commit.
- [ ] Then: Shad's real-mic test (list below), then STATUS.md/BUGLOG update.
- [ ] Shad later: DASH's own Claude calls (src/dash2/src/ai.js) skip pii-guard; demo laptop: download Parakeet/Kokoro beforehand.

**2026-12-08 ~01:00: PAUSED by Shad ("pause all").** Briefs: .claude/briefs/STATE-2026-12-07-night.md (goal, owners, decisions).
DASH is now part of FacultyMind (one app, one tray, one name; licence Shad only). Commits 49b53f1..44f85d6, npm test 698 / 0 fail / 10 todo.
- [x] Shared Claude pool (49b53f1); DASH source under src/dash2, pruned, deps, packaging (4cad04c); host + single instance + run-once quit, 30 s cap (d54804a); one tray, no "DASH 2.0" text (5dcdd7a); sub-tabs Dashboard/My DASH/Saved/Map/Folders/DASH Settings (21f40eb); icon fixed (ed29293).
- [x] Voice/overlay runs FacultyMind (551736a, 6cda736, 44f2c34, 60e8782, 459f192): 61-utterance table, STT spellings (ShadSync/Bloom's/BAETE/ICE301/CLO2), lock respected.
- [x] Live-test fixes: vault "find <word>" (a723ec4, 14fbb9e), offline fonts + "tips" branch (ceb02b9), delete class at a time (d4c79d2), chat flicker (9855855), finite pulse (1703e81), email logs content-free (defc02b), sub-tabs without AI picker + FacultyMind AI names (432292a, a52e5d1, 44f85d6).
- [x] Shad decided: close = quit all; brain pauses on blur; exam guard does nothing; quit cap 30 s; knot overlay always visible, closes with FacultyMind; no other author names anywhere.
- [ ] **W6 (stopped before any edit): DASH offline fallback** (Shad): Claude first; offline → FacultyMind's qwen2.5:3b for commands/text; ask ONCE whether to install a vision model via Ollama (qwen3-vl:4b) for screen features; "no" remembered; screen asks then get one clear line. Fine-tune qwen later.
- [ ] **Opus QA (stopped):** security of prepareWebview / home:* trust / executeJavaScript turn injection / presetIntent; global shortcut clashes; offline voice on a fresh install (Parakeet 490 MB download); models in the installer; RAM vs 8284c96 on 8 GB; npm test twice (flaky dash2-seam?).
- [ ] Shad: real-mic test (Ctrl+Alt): "vault kholo", "show the weak CLOs for ICE301", "export the BAETE report for ICE301", "remind me in 2 minutes…", "open Chrome and search BAETE criteria" (→ DASH). Restart dev app first; no other test instance running.
- [ ] Low: ~20 DASH error/help texts still say "Claude Code" → "Claude (my login)"; overlay idle CPU (static frame); BAETE export alert() → toast; proper 256 px icon art; DASH dashboard pages light theme (after Dec 13); "Start with Windows" card (remove?).
- [ ] Note for Shad: 4 DASH files are exempted by name from the cloud-call test (ask-error.js, llm.js, stt.js, src/ai.js): DASH's own cloud calls, his privacy call later.

**2026-12-07 (later): DASH works with the Vault, Schedule, reminders and Email by chat** (commits b0a7dae, 3cfdfdc, eb3e231, 9df8993).
   - [x] DASH-1 commands routed mid-conversation (only clean DASH commands; chat follow-ups stay chat).
   - [x] DASH-2 Vault: any file kept encrypted (Add > File, drop, floating chat "save it to my vault", chat "create a file named x.txt with: …"); find by part of the name or note text; "open X" opens the one clear match; delete by chat with a confirm button.
   - [x] DASH-3 add/delete class by chat (confirm button), lesson log by chat.
   - [x] DASH-4 reminders actually go off (Windows notification + DASH message, Done / Snooze); list and cancel by chat; no flood of old reminders.
   - [x] DASH-5 new email → DASH message with Summarise / Show whole email / attachment Open or → Vault (code-written, instant; student-looking emails summarised by the local model only).
   - [x] Gmail reconnected by Shad; email alert live-tested 2026-12-07: alert in DASH 87 s after sending (2-min poll), Summarise / Show whole email / attachment Open / → Vault / open from vault all work (Shad: "working").
   - [ ] **TODO after the MVP (Shad, 2026-12-07: "leave as it is now, remind me later")**: the email classifier (classifyBatch) sends sender + first line to Claude. Proposed: student-looking emails (student address / ID) sorted by rules only, everything else stays on Claude. Remind Shad after Dec 13.

**2026-12-07: MVP show on Dec 13 (Shad).** Priorities he set: every visible button works, the app is fast,
Gmail works (click an email → whole email + attachments), AI on **Claude (my login)** for now; accuracy,
local-model tuning and the clean-PC install come later; after the MVP, AI update + DASH work (Shad has a plan).
Email, Local Vault, Quick Portal and DIU Teachers Portal are core features again (always shown).
   - [x] Button sweep of every screen on a scratch demo profile (Claude login), findings in .claude/BUGLOG.md.
     Fixed: LAB2, EM1-EM4, BL11, SS6, SCH3, SET2, VC2, AI3, VA4, VA5, PT1, SS8 (commits 19089db..2580de3). 409 tests, 0 fail, 14 todo.
   - [x] Hero flow on Claude login: Bloom's paste 3.5 s, paper upload 1.0 s, import 0.26 s, explanation 17 s (local model: course aggregates stay local), PDF 0.5 s.
   - [ ] **Shad: reconnect Gmail** (Email → Connect Gmail Account; the saved sign-in is expired, Google answers invalid_grant). Then Claude tests the reader + attachments on the real inbox (no content in logs/docs).
   - [ ] **Shad: Google OAuth app in "Testing" mode?** Then the Gmail sign-in expires after 7 days and would break again before/at the demo. Fix: Google Cloud Console → OAuth consent screen → Publish app (In production), or reconnect on the morning of Dec 13.
   - [ ] Decision for Shad: with Claude login, should the weak-CLO explanation also go to Claude (course aggregates only: CLO %, question topics, no names/IDs)? Today it stays on the local model (17 s). Recommended: yes for the demo, behind the same PII guard.
   - [ ] Open, low: SY2 Syllabus Doctor marks a CO "aligned" with no matching week (accuracy, later). Email: remote pictures are not loaded (privacy; "Open in Gmail" shows them).
   - [ ] Code freeze Dec 12; rehearse the demo script (docs/DEMO-SCRIPT.md) on Claude login.

**2026-11-28: real-question audit, BL9, installer, Syllabus Doctor.**
   - [x] Audit of Shad's 289 unique past questions (975 imported records = 3x duplicates, levels read off images by a 3B model). Answer key by Claude (private, `eval/data/private/shad-bank-claude-key.json`): saved levels 37.7% right; engine 57.2% → **67.7%** after BL9 (0f0de62). Report + per-question CSV on Shad's Desktop ("FacultyMind question labelling" folder), never in git.
   - [x] Unchecked KB records never decide a level (e6f6cb3). `scripts/kb-cleanup-import.js` on a COPY: 975 → 289 records, 0 checked, no other table changed, integrity ok.
   - [ ] **Shad: OK to run the KB clean-up on the real DB?** (dedupe + uncheck the image import; questions kept)
   - [x] B6/B7 (fac1c5f): yml is the build config; packaged app opens its DB on a fresh profile (the yml had dropped better-sqlite3 + seeder.js), offline model + OCR data seeded, Word papers read in-process (no 685 MB converter).
   - [x] Syllabus Doctor (42f13fe): scripts/test-syllabus-mapper.js all green.
   - [x] Demo script draft: docs/DEMO-SCRIPT.md.
   - [ ] Bloom's on real questions: 67.7% → 90%. Next: second rater (Shad labels ~50 in label-these.csv), then rule work on the remaining misses.
   - [ ] CLO/PLO check of the past questions: needs the course outlines (CLO statements + CLO→PLO map) per course.
   - [x] Hybrid eval re-measured with qwen2.5:3b (old 95.1% was gemma's answers): shipped hybrid 85.4% test (= rules; nothing routed on the test split after BL9), dev 99.0%. Conflict, recorded: on the synthetic eval's medium items qwen beats the rules 17/20 vs 15/20, but on 140 real medium questions it lost 76 vs 94. Kept medium with the rules (real papers outweigh synthetic); revisit with gemma on 16 GB machines or a better local model.
   - [ ] Teacher trial; 8 GB laptop test; clean-PC install test of the new installer.
   - [x] gemma4:e2b vs qwen2.5:3b on the 257 real questions (same lean request as the app, answer key as above). Current routing (low+flag): gemma 70.0%, qwen 68.1%. Medium routed too: gemma 70.4% (fixed 19 / broke 18 rules answers), qwen 60.7% (fixed 10 / broke 29). Median 1.36 s vs 1.47 s per call; unparsed 1 vs 8. Pre-set rule (switch if ≥ 3 points better): gemma +2.3, so no automatic switch; medium routing gains nothing with either model, so it stays rules-only. Gemma is never worse; its cost is RAM (0.9 GB free vs 3.1 GB on the 8 GB laptop, Bloom's step only).
   - [x] **Default model: qwen2.5:3b stays** (laptop runs 2026-11-28 and 2026-12-06, both fail the gemma swap rule). Original rule: Gemma if a full hero-flow run on the 8 GB laptop with Chrome + Word open stays under 60 s without swapping; otherwise qwen.
   - [x] 8 GB laptop (DCL, 7.75 GB), full flow, Chrome + Word open, 2026-11-28 (lap-test kit, `npm run laptop-check:full`): gemma first: model load 91.7 s, flow 54.8 s (explanation 52.0 s), free RAM hit 0.00 GB, paging avg 13,337/s → FAILS the no-swap rule, no switch. qwen second: load 170.5 s, flow 122.6 s (explanation 118.6 s), paging avg 3,185/s; likely skewed by running after gemma pushed Chrome/Word to disk.
   - [x] Re-run on the laptop with qwen first, after a reboot, Chrome + Word open, 2026-12-06 (RESULTS-DCL-qwen-first.txt): 0.98 GB free at start. qwen2.5:3b: model load 57.1 s, flow 50.6 s (Bloom's 8.1, explanation 42.5; < 60 s), 107.8 s with load, lowest free RAM 0.09 GB, paging avg 4,607/s (peak 25,817) → still swaps. The 122 s in the first run was an order effect. gemma second: flow 19 s, but 0.01 GB free, paging avg 31,063/s (skewed by running after qwen; fails anyway). **Decision: qwen stays the 8 GB default; no switch to gemma.** The laptop has ~1 GB free before the app starts, so the model load and explanation are the cost.
   - [ ] On 8 GB with apps open the slow parts are the model load (1.5-3 min) and the explanation (52-119 s), not Bloom's or the import. Plan (in order): load the model in the background when the app starts; shorter explanation output; tell the teacher what is happening instead of a silent wait.

**2026-11-27: the hero flow now runs end to end in the app UI** (scratch profile, local qwen2.5:3b, Desktopdemo files): paper → Bloom's 8.4 s → marks-sheet preview (paper picked, CLO suggested per question) → import 0.2 s → attainment + AI explanation 9.1 s → BAETE PDF 0.2 s (explanation included) ≈ **18 s machine time**. Commits 11ab295 (saved analyses, migration 008), d35c70f BL3, 6e569ac (per-question sheet + paper join), c6b6f90 (weak-CLO explainer), 0a4f343 BL4/BL5 (PDF text layer: 141/141 questions identical to MarkItDown, 17-20 s → ms), c94b130 LAB1 (Labs flag, default off; fresh-install default claude-login), ef2d812 (preview polish). npm test 381 / 0 fail / 14 todo.
   - [ ] **Shad:** back up %APPDATA%acultymind (facultymind.db + -wal + -shm) before the next launch: migration 008 adds one empty table (copy run clean: 33 tables unchanged, integrity ok).
   - [ ] **Shad:** Labs is now OFF by default on every install, including yours: Email/Vault/portals are hidden until you tick Settings > Labs.
   - [x] Decision (Claude, on Shad's "decide yourself", 2026-11-27): course aggregates stay local-only; with the local model off the explanation is the code-written one (now names the weak question's topic too).
   - [x] Local AI ON by default again (10c799a, Shad 2026-11-27; FM_LOCAL_AI=0 turns it off).
   - [x] Full UI flow on a COPY of Shad's real profile (real settings, local on): Bloom's 11.1 s, import 0.25 s, explanation 18 s, PDF 0.5 s ≈ 30 s, 0 CSP violations. Real DB backed up first: backups\pre-008-2026-11-27T07-53-23-555Z (integrity ok, counts match). His saved model is gemma4:e2b, which is not installed: the app switches to qwen2.5:3b by itself.
   - [x] Re-run after BL8 (2026-11-27 night, copy of the real profile, qwen2.5:3b): Bloom's 14.1 s (Q1-Q5 = C1-C5, correct), import 0.25 s, explanation 13 s (topic-specific, numbers checked), PDF 0.5 s: about 28 s end to end, 0 CSP violations. With Ollama down the upload falls back to the rules in 0.33 s; the earlier hang was the full-screen game, not the fallback.
   - [x] Explanation quality (c4edb8b): FACTS carry each question's topic + Bloom level from the joined paper; code picks the weakest question. qwen2.5:3b on 6 per-question papers: topic-specific advice 0/6 → 6/6, right weakest question 5/6 → 6/6, fact-check 6/6; CIA scenarios 8/8 unchanged (`eval/tools/explain-topics.js`). Live: "Teach the Observer and Singleton design patterns…". gemma4:e2b is no longer installed, so no gemma comparison. A course imported before c4edb8b gets topics after its sheet is imported again.
   - [x] BUG-BL6 (66d9f72): paper results labelled Q1.. under "Question". BUG-BL7 (d7dbe10): status text left in the CLO box after an upload. BUG-PJ2 (7bca987): blank course code → from the file name.
   - [x] SEC-CSP1 (d2647ff): script-src has no 'unsafe-inline'; 17 inline handlers → data-action (js/actions.js). Verified in the app: 0 inline handlers, 0 CSP violations.
   - [x] Vault-title check (read-only, on a copy of the real DB, booleans only): 3 vault rows, 0 titles contain their password (1 title contains its username, not a secret).
   - [ ] **Shad:** ~50 labelled DIU questions (~20 double-labelled); one real teacher trial.

0. **2026-11-25 (later): Shad switched the app to "Claude (my login)" (claude CLI, Pro login) and turned the LOCAL MODEL OFF until he says so (`FM_LOCAL_AI=1` or choosing Local AI in Settings re-enables). Student-data tasks refuse instead of going to Claude. Re-enable local before the competition build.** 0a. **2026-11-25: default switched BACK to `qwen2.5:3b-instruct` for the 8 GB competition laptop (laptop-check: same ~11 s warm, 3.1 GB free vs 0.9 GB with gemma; see LAPTOP-RESULTS-2026-11-25.txt). gemma4:e2b stays selectable in Settings for 16 GB machines.** Earlier: local model switched to `gemma4:e2b` (Shad, 2026-11-11; commits `be0396d`, `8032401`).** Bake-off in [eval/MODEL-COMPARISON.md](eval/MODEL-COMPARISON.md): routing 93.6%, entities 96%, explanations 8/8, ~2.5 s/call, but **~4.6 GB RAM loaded** (qwen2.5:3b ~2.1 GB, kept installed as the light fallback). Open:
   - [ ] **8 GB laptop test** of gemma4:e2b (Windows + Electron already use ~3-4 GB; may swap and break the < 60 s target). If it fails, switch back to qwen2.5:3b-instruct for the competition laptop.
   - [ ] Shad's saved `ollama_model` setting overrides the code default: he set Gemma in Settings; a fresh install must `ollama pull gemma4:e2b`.
   - [x] Run the hero flow live in the app: done 2026-11-27 on qwen2.5:3b (the default since 11-25), ≈ 18 s machine time.
   - [ ] Decision for Shad: add a small code calculator so arithmetic in chat is exact (Gemma answered 17% of 240 as 40, then corrected to 40.8). Outside the hero flow, so not started.
   - [ ] Remaining misses from the fresh-50 test: course code not extracted for schedule questions (harmless). Fixed: "mark all present" intent, reminder time ("tomorrow", "ajke 3tay"), vault password (`entity-fixups.js`).
0b. **DASH AI handler test (later, Shad 2026-11-11).** Routing and entity extraction are measured (99.1% / ~95%), but the handlers behind the 19 intents in `module-router.js` have never been run end to end. Run ~20 commands (reminders, schedule, vault save/search, data add/edit/delete, marks/attendance entry, email) against a COPY of the demo DB, never the real one, and list which really work. Check: handlers that say "set your API key" while on Ollama, `SHADSYNC_UPDATE` routed to `handleDataAdd`, and email handlers blocked by the Gmail `invalid_grant` login error.
1. **Bloom's level: hybrid WIRED IN (Shad OK 2026-11-22).** `blooms-engine.js` with no OpenRouter key: rules keep high confidence; medium, low and flag questions go to the local model one per call with the lean prompt (`bloomsCloMappingPromptLean`); Ollama down → no calls, rules' answers stand; cloud route unchanged (low only). Eval now uses the engine's own routing, prompt and parser: same 95.1% (all lean answers were cache hits = byte-identical prompt). Live on gemma4:e2b: **10-question paper 8.0 s end to end** (6 model calls, ~1.3 s each). **Only for pasted text so far** (see the decisions below). num_ctx 4096 (= chat) so going chat → Bloom's doesn't reload the model (~15 s); re-scored live, same answers as 8192. Background: Rules alone: test 85.4% (dev saturated at 99%, rules don't transfer). Hybrid eval arm (`npm run eval -- bloom-hybrid`, `638aa93`): rules for high confidence + gemma4:e2b for the rest, one question per call, **lean prompt (level + verb only): test 39/41 = 95.1%, 0 malformed JSON, ~1.3 s/call, ~7 s per 10-question paper**. BUG-BL1 fixed on the way (`ff37b62`).
   - [x] **Decision for Shad:** wire it in → yes, done 2026-11-22.
   - [x] **Decision for Shad:** uploaded papers now run the local hybrid too (`applyLocalHybrid` in `document-dropper.ingestAndMap`), done 2026-11-25. Not yet run on a real upload in the app UI.
   - [x] **Decision for Shad:** local-first, done 2026-11-25: `blooms:map-clos` drops the OpenRouter key when Ollama is up; the key is only the fallback.
   - [x] Run from the app UI: done 2026-11-27 (upload, qwen2.5:3b, 8.4 s for 5 questions).
   - [x] BL2 fixed 2026-11-22: the Ollama check flipped to "down" 2 s after a good answer (socket timeout); 6/6 live runs OK after the fix.
   - [ ] Note: 3 other Bloom's Ollama calls still use num_ctx 8192 (lesson plans `blooms-engine.js:158`, the cloud/full-AI fallback `:347`, `:521`): each switch from chat costs a ~15 s reload. Not on the hybrid path.
   - [ ] 8 GB laptop test (may scale the timings).
   - [ ] ~50 real DIU exam questions labelled by Shad, ~20 double-labelled by a colleague (agreement figure), stored in gitignored `eval/data/private/`: the only truly independent test.
1b. **Day 4: eval suite (`npm run eval`)** — see the Day 4 list below. Day 3 is done (B2/B3/B8, X1, B4/SH1/SH2, SC1).
2. **Follow-ups from Day 2:** remove `'unsafe-inline'` from the CSP (convert 18 inline handlers); check pre-V1 vault titles for leaked passwords (real-data step, needs Shad's OK).
3. ~~Real ICE415 sheet~~ **DONE 2026-11-11 (Shad approved after a copy run):** imported into the real DB (31 students encrypted, 11 columns, 341 marks, cell-exact; ICE301 demo unchanged). Backup: `%APPDATA%acultymindackups\pre-ice415-2026-11-10T22-34-25-687Z`. Shad moves the original `.xls` out of `docs/` himself (it is gitignored, never committed).

---

## 7-day sprint (Oct 29 → Nov 5, 2026)

### Day 0 — Oct 29 (tonight)
- [x] Product direction + working rules in CLAUDE.md
- [x] QUALITY.md, ROADMAP.md
- [x] Docs drift: BUGLOG, SPRINTS (short updates)
- [x] S1: design the encryption + migration, run it on a DB copy, show the evidence (`f6d01b7`, branch `fix/s1-student-encryption`)
- [x] S1: applied to the real DB and verified (35/35 encrypted, 0 plaintext); key recovery file + key transfer in export/import (`f2b7402`)

### Day 1 — Oct 30: student data protection
- [x] S1 real field encryption + migration (existing `X_enc` rows, `name_anon` form-path bug)
- [x] S3 per-install vault key + HKDF subkeys; real DB re-keyed and verified (`d2bd8f1`)
- [x] S2 anonymise before any cloud-bound call (`603ead7`, + R1); hardening: fail closed, local-only policy for student-data paths (`0f30c72`)

### Day 2 — Oct 31: app security + data loss
- [x] S4 email XSS, S5 raw keys to renderer, S6 session not enforced in main, S7 navigation/webview guards
- [x] A3 PIN replace without old PIN, V1 password in vault title
- [x] DevTools off in packaged builds
- [x] B5 WAL-unsafe export (done with S1)
- [x] D1 attendance wipe, D3 failed import closes DB

### Day 3 — Nov 1: hero flow works for any course, on Ollama
- [x] `getApiKey` helper (B2, B3, B8)
- [x] X1 pdf-parse v2 fallback
- [x] Multi-course ShadSync (B4, SH1, SH2), SC1

### Day 4 — Nov 2: eval suite (`npm run eval`)
- [~] Deterministic parts first. `npm run eval` (`eval/`, frozen 70/30 split, `eval/REPORT.md`): ShadSync math PASS 100% (63 checks); **marks-sheet import PASS 100% cell-exact (858 cells; new flexible `assessment_columns`/`assessment_marks` tables, migration 007, `marks-importer.js`, IPC `shadsync:import-marks-sheet` with dry run)**; question extraction PASS 99.2% on synthetic papers (real phone photos: best 64% end-to-end, see `eval/OCR-BAKEOFF.md`). Intent router: **PASS 99.1% on the held-out test (325/328; 1,100 commands, 19 intents, English/typos/Banglish, target 90%)**. Rule fast path (`src/modules/ai/intent-rules.js`): rules decide 96% of commands with 100% precision, 78% instantly (no model call, median 0 ms vs 2.4 s); for reminders/vault/CLO-map the rule fixes the intent and the model only fills details. Model alone on the same commands: 81.7%. **Local model comparison (`eval/MODEL-COMPARISON.md`): Qwen3.5 4B beats the current Qwen2.5 3B at routing (93.6% vs 82.0%) and entity extraction (100% vs 60%) but is ~4x slower and invented numbers in 3/8 explanations (checker caught them); Gemma 4 E4B still to test; default model not switched yet.** Caveats: commands and rules share an author (templates), so real teacher phrasing will score lower: collect real commands in the teacher pilot as a separate set. Full first run takes ~55 min (model answers cached in gitignored `eval/.cache`); slow tier runs with `npm run eval -- intent-router` or `--all`.
- [x] Bloom's/CLO harness (confidence, dev/test split, ambiguity) — `0837807`; rule fixes 2026-11-21: dev 99.0%, test 85.4% (target 90%, still open)
- [ ] Fix failing mapper tests (ice2345, clo-mapper-fast Q3a); all test scripts exit non-zero on failure

### Day 5 — Nov 3: speed + explanations
- [ ] pdf-parse/mammoth first, MarkItDown fallback; Syllabus Mapper < 60 s
- [ ] AI gap explanations with automatic fact-check

### Day 6 — Nov 4: product shell + packaging
- [ ] Labs flag (Email, Vault, WhisperFlow, Cortex, DIU Portal hidden in competition build)
- [ ] First-run onboarding with demo course, progress bars, friendly errors
- [ ] One build config (B7); bundle converter, Tesseract data, embedding model for offline first run (B6)

### Day 7 — Nov 5: release candidate
- [ ] Full `npm test` + `npm run eval`
- [ ] End-to-end hero flow on a real course
- [ ] Bug bash
- [ ] v0.9 installer

---

## After the sprint (Nov 6 → Dec 26)
- **Teacher pilot:** real faculty use it; log time saved per task (validation evidence for judges).
- **Accuracy push** on held-out data until every QUALITY.md target passes.
- **Polish:** UI, error messages, onboarding.
- **Demo mode:** scripted, offline, reproducible.
- **Code freeze: Dec 19.** After that only fixes for demo-blocking bugs.
