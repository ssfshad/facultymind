# FacultyMind: Production Roadmap, 13–26 December 2026

Target: **International AI Builders Congress, Sat 26 Dec 2026, Daffodil International University.**
Written 2026-12-11 (office PC) from the repo state at `fable/dec11-bugs` ff004f2. This file does not
replace [ROADMAP.md](../ROADMAP.md) (session log + NEXT UP), [STATUS.md](../STATUS.md) or
`.claude/BUGLOG.md`; it is the two-week plan that those files feed.

Conventions:
- **(proposed)** = a number, date or method that is not recorded anywhere in the repo; Shad confirms or changes it.
- **not recorded** = the repo does not say.
- **Office** = office PC (cannot run the app; no Ollama, no `bin/converter.exe`; code verifiable by `npm test` only; pushes `fable/*` branches).
  **Home** = home PC / laptop (runs the app, Ollama, real profile; live-tests and merges into `audit/tests-and-benchmarks`).
- Constraints that bound every item below (`.claude/CLAUDE.md`): no new features outside the hero flow and the current DASH set
  before Dec 26; one bug at a time with a test and a full `npm test`; anything touching `%APPDATA%` data runs on a COPY first and
  waits for Shad's OK (Working Rule 2); no student data, keys or inbox content in git, issues or this file; `emailbridge-main/` untouched.

Contents: 1 Snapshot · 2 Exit criteria · 3 Workstreams A–J · 4 Day-by-day schedule · 5 Risk register · 6 Decisions for Shad ·
7 Cut list · 8 After 26 Dec · Appendix: contradictions between documents

---

## 1. Where we stand on 12 Dec

Result of the 12 Dec demo itself: **not recorded** (this file was written the day before). Fill in on 13 Dec:
`Demo 12 Dec: hero flow pass/fail ___ · voice shown yes/no ___ · new bugs ___ · judge/teacher feedback ___`.

### 1.1 Branches

| Branch | Head | State | Source |
|---|---|---|---|
| `audit/tests-and-benchmarks` (integration) | f51374b | Frozen demo build of 12 Dec | ROADMAP NEXT UP 2026-12-11; issue #7 |
| `fable/todo-bugs` | 9790413 | 10 commits ahead, 3 behind integration (based on 6b59566). Unmerged, on hold by Shad until after the demo | issue #5 |
| `fable/demo-files` | f09184b | 2 commits ahead (`scripts/make-demo-files.js`). Unmerged; home PC pulled the script file only | issue #2 comment |
| `fable/dec11-bugs` | ff004f2 | 9 commits ahead holding about 25 fixes/features of 11 Dec. Unmerged, none seen live | issue #7; BUGLOG 2026-12-11 |
| `fable/docs-drift` | 4043afd | Merged (3054ab7) | issue #4 (closed) |
| `main` | e8cf638 (2026-11-16) | 203 commits behind integration; default branch of the public repo | `git log` |

Files changed on both `fable/todo-bugs` and `fable/dec11-bugs`: `src/main/main.js`, `src/modules/ai/module-router.js`,
`src/modules/email/email-backend.js`, plus BUGLOG/ROADMAP/STATUS. Expect merge conflicts there.

### 1.2 Works and verified

| Item | Evidence | Source |
|---|---|---|
| Hero flow by clicks, Wi-Fi off, provider "Claude (my login)", presentation laptop, 2 runs: CLO Mapper < 8 s, import ~15 s incl. clicks, explanation 17 s, PDF 2 s; run 2 every step < 5 s | Rehearsal 2026-12-11, build 6b59566 + #4 docs | issue #2 comment |
| Hero flow on local qwen2.5:3b, dev machine: about 18 s; copy of a real profile: about 28–30 s | 2026-11-27 runs | ROADMAP 2026-11-27 |
| 8 GB laptop (7.75 GB, Chrome + Word open, qwen first after reboot): flow 50.6 s (Bloom's 8.1, explanation 42.5), 107.8 s with model load, lowest free RAM 0.09 GB, paging avg 4,607/s | 2026-12-06 `laptop-check:full` | ROADMAP 2026-11-28 block; FRD NFR-01/06 |
| ShadSync attainment maths 100% (63 checks); marks import 100% cell-exact (858 cells); question extraction 99.2% (synthetic); intent router 99.1% (328 held-out) | `npm run eval` | `eval/REPORT.md` |
| Weak-CLO explanation: fact-check 8/8 scenarios, topic-specific 6/6 (qwen2.5:3b) | `eval/tools/explain-topics.js`, `eval/MODEL-COMPARISON.md` | ROADMAP 2026-11-27 |
| Student identifiers AES-256-GCM per field, per-install key in Credential Manager, HKDF subkeys (S1, S3); redactor on FacultyMind's cloud calls, fail closed (S2); S4–S7, A3, V1, D1, D3, B5 fixed; CSP without `'unsafe-inline'` (SEC-CSP1) | Real DB migrated and verified on a copy first | STATUS headline notes; ROADMAP Day 1–2 |
| Button sweep of every screen, 12 bugs fixed | 2026-12-07, scratch profile | BUGLOG "MVP button sweep" |
| DASH by chat (vault, schedule, reminders, email alerts) live on the scratch profile; email alert live with Shad | 2026-12-07 | STATUS note; ROADMAP 2026-12-07 |
| Automated suites at the demo build: 974 `npm test` + 234 `src/dash2/test` at 6b59566 | Count to be re-taken | `docs/DEMO-SCRIPT.md` |

### 1.3 Fixed or built, not verified live

| Item | Where | Check that closes it |
|---|---|---|
| 10 todo bugs: A1, A2, B9, MR1, MR2, SY1, C1, B12, HARDEN-1, HARDEN-2; plus BL12 (plain-text uploads without the converter) and B10 (retired cloud model IDs) | `fable/todo-bugs` | issue #5 "How to check" 1–3 |
| ER1, EF2, EC1, RM2, UI-SEL, DH-LINK, EM7 | `fable/dec11-bugs` 15ce923 | issue #7 live checks 1–7 |
| PLAY-1 | same branch | live check 8 |
| ROUTINE-1 (feature), SCH-DUP | same branch | live checks 9–10 |
| TIME-FMT (feature), SET-UI (UI regroup) | same branch | live checks 11–12 |
| KB-PDF, KB-COURSE, KB-ROW, VAULT-CLIP2, EMAIL-CAT | same branch | live checks 13–16 |
| DEMO-BROWSER, DEMO-CORPUS (21,792 generated wordings through the real routing), DEMO-CAL (24-line calibration) | same branch | live checks 17–19 |
| DICT-WINS, REMINDER-SPOKEN | same branch ff004f2 | live checks 20–21 |
| Dec 9 features: email filter/search/reply/send, attachment to folder, file write, vault clip, dictation no-duplicate, bring-to-front, name pronunciation | integration (merged) | issue #3 items 1–10 (no reply recorded) |
| Email memory (migration 009) | integration; OFF by default | Shad's switch (Working Rule 2) |
| Packaged app opens its DB on a fresh profile; offline model + OCR data seeded (B6/B7, fac1c5f); packaging + build check (132f629); DevTools off packaged (87dbe67) | integration | Clean-machine install: never run on the current build (FRD NFR-18, A15) |

### 1.4 Open

| ID / item | Severity (as recorded) | Source |
|---|---|---|
| BUG-002 SQLCipher whole-file encryption blocked on Windows; DB is plain SQLite, marks/schedule/settings unencrypted | MEDIUM | BUGLOG; `.claude/DECISIONS.md` ADR-002 ("Revisit SQLCipher after Dec 26") |
| Bloom's level: 67.7% exact (79.8% within one level) on 257 real questions against a Claude-made, non-blind key; 85.4% on the synthetic test; target 90% | QUALITY FAIL | `eval/REPORT.md`; ROADMAP 2026-11-28; DEMO-SCRIPT |
| Question→CLO mapping, Syllabus Doctor gaps: no measured figure against a teacher map | not measured | `eval/REPORT.md` "Not yet measured"; needs course outlines |
| BUG-SY2 Syllabus Doctor marks a CO aligned with no matching week | LOW | BUGLOG |
| BUG-EM5 Gmail sign-in expired; OAuth app possibly in Testing mode (7-day refresh tokens) | MEDIUM | BUGLOG |
| OFFLINE-1, CHAT-EXPORT, LOCAL-CHAT-PROMISES, LOCAL-RELOAD, EXPLAIN-DUP | bugs from the 11 Dec rehearsal | issue #6 items 1–5 |
| CLARIFY, TEACH-ME, MEMORIES | behaviour asks, not bugs | issue #6 items 6–8 |
| Voice "paste the link" said "I couldn't see your screen" | re-test after DH-LINK | BUGLOG 2026-12-11 |
| Dark mode: more broken spots reported, only the dropdown documented | needs one screenshot per spot | issue #7 |
| S8 OAuth without `state`; S9 fixed PBKDF2 salt in `portable-config.js`; S10 `npm audit` (12 in production deps at audit time); S11 root `.env` | Medium/Low | STATUS §6 |
| Privacy exceptions: DASH's own Claude calls skip pii-guard (4 files exempt from the cloud-call test); Hands screenshots unredacted; email `classifyBatch` sends sender + first line to Claude; chat-mic audio to cloud Whisper | Shad's call | FRD 10.2; BUGLOG 2026-12-09 |
| 4 test failures where `bin/converter.exe` is absent | fixed by BL12 on `fable/todo-bugs` (office PC: 984 tests, 0 fail, 0 todo); still present on `fable/dec11-bugs` until merged | issue #5 comment; issue #7 |
| 5 `src/dash2/test` file-path tests fail on the office PC (also on the untouched base); test names **not recorded** | environment | issue #7 |
| DASH reflex layer runs on rules: no FastRoute key on the laptop (the key is optional) | by configuration | `src/dash2/companion/index.js`; ROADMAP 2026-12-11 |
| Clean-machine install; competition-laptop transfer; signed installer | never done on the current build; `electron-builder.yml` has signing commented out | FRD NFR-18/19; STATUS §4 |
| KB clean-up on the real DB (975 → 289 records) | waits for Shad's OK | ROADMAP 2026-11-28 |
| Real-user validation: no teacher has used FacultyMind | — | CLAUDE.md; BRD BR-10 |
| Repo front door: no root `README.md`; debug files tracked at the root (`crash-log*.txt`, `debug-output*.txt`, `test-ocr*.mjs`, a stray `C:Users…proposal_text.txt`) | hygiene, public repo | `git ls-files` |

---

## 2. Goal state for 26 Dec: exit criteria

"Production-ready entry" means every row is either met or carries a written, honest statement of the gap in the
deck and in `docs/` (FRD NFR-20). Rows marked **MUST** block the build of record.

| # | Criterion | Target | How it is measured | Source of target |
|---|---|---|---|---|
| E1 **MUST** | Hero flow on the competition laptop, installed build, Wi-Fi off, warm model | < 60 s end to end; 5 of 5 consecutive runs (proposed count) | Stopwatch + `npm run laptop-check:full`; record Bloom's / import / explanation / PDF | CLAUDE.md; FRD NFR-01 |
| E2 | Same flow cold (app start → first result) | Recorded and stated; no silent wait > 10 s without a progress message (proposed) | Stopwatch from launch | FRD NFR-13; ROADMAP 2026-11-28 plan |
| E3 **MUST** | ShadSync maths; marks import | 100%; 100% cell-exact | `npm run eval` → `eval/REPORT.md` on the build-of-record commit | QUALITY.md |
| E4 | Question extraction PDF/DOCX | ≥ 98% | `npm run eval` | QUALITY.md |
| E5 | Bloom's level | ≥ 90% exact against teacher labels, ±1 also reported; confident vs flagged split and flag rate | Shad's ~50 labelled questions (~20 double-labelled) in gitignored `eval/data/private/`; dev/test split fixed before tuning | QUALITY.md |
| E5-fallback | If E5 is not reached | The measured figure, n, rater and flag rate are on the slide; "90%" appears nowhere; one-click correction shown live | Slide + doc review | DEMO-SCRIPT; FRD NFR-20 |
| E6 | Question→CLO mapping | ≥ 90% agreement with a teacher map, or "not measured: no teacher map" stated | Pilot teachers' accepted-unchanged rate (FRD 12.2) | QUALITY.md |
| E7 | Syllabus Doctor gaps | Precision and recall ≥ 90%, or stated as not measured; SY2 fixed or listed | `tests/unit/syllabus-gaps.test.js` + labelled set if one exists (not recorded) | QUALITY.md |
| E8 **MUST** | Gap explanations | 100% of cited numbers/questions exist in the data | `explain-check` in the eval run + `eval/tools/explain-topics.js` | QUALITY.md |
| E9 | Intent router | ≥ 90% | `npm run eval` (99.1% recorded) | QUALITY.md |
| E10 **MUST** | Automated suites on the home PC, build-of-record commit | `npm test` 0 fail, 0 todo; `src/dash2/test` 0 fail | Run twice (flaky check) | Shad 2026-12-11 "QA 100%" (issue #5) |
| E11 **MUST** | Open bugs | 0 OPEN at CRITICAL/HIGH in BUGLOG; every MEDIUM either fixed or in `docs/KNOWN-LIMITATIONS.md` | BUGLOG review on 22 Dec | BUGLOG priority rules |
| E12 **MUST** | Live verification | Issue #7 checks 1–21, issue #5 checks, issue #3 items 1–10: each pass, or the feature is cut from the demo and listed | Pass/fail line per item in the issue | issues #3 #5 #7 |
| E13 **MUST** | Installer | `FacultyMind-Setup-<version>.exe` installs on a second machine that never had FacultyMind, first run offline, hero flow passes | FRD scenario A15; SECURITY.md §8 | FRD NFR-18 |
| E14 **MUST** | Privacy | `tests/integration/pii-leak.test.js`, `tests/unit/pii-guard.test.js`, cloud-call scan green; DevTools unreachable in the installed build; 0 student identifiers in any cloud request during pilot sessions | Tests + manual Ctrl+Shift+I on the installed app + log review | CLAUDE.md non-negotiables; FRD NFR-08 |
| E15 | Security statement | One page, every claim traceable to a test or file; exceptions listed | `docs/SECURITY-STATEMENT.md` review against FRD 8.2 and 10.2 | BRD BR-09 |
| E16 | Real-user validation | ≥ 1 teacher completes the hero flow (recorded minimum, BRD BR-10); 3 teachers (proposed target, FRD 12.2 suggests 3–5) | Session sheets (WS-H) | BRD BR-10; FRD 12.2 |
| E17 | Memory on 8 GB | Recorded: free RAM and paging during the flow; no crash; statement of minimum spec | `laptop-check:full` | BRD O5; FRD NFR-06 |
| E18 | Reliability | 2-hour soak (proposed): 10 hero flows + idle, no crash, memory growth < 200 MB (proposed) | Task Manager log + `crash.log` | — |
| E19 **MUST** | Rehearsals | 2 full dress rehearsals passed on the competition laptop, the second on the build of record | Checklist of issue #2, timed | this plan |
| E20 | Backup | Screen recording of one clean hero flow on the build of record, on the laptop and on a USB stick | File exists and plays offline | DEMO-SCRIPT checklist |
| E21 | Commercial | Pricing hypothesis and one department-licence conversation logged | Note in `docs/` (no names without consent) | BRD BR-10 |

---

## 3. Workstreams

### WS-A. Merge and live-verify the 11 Dec work

**Scope:** bring `audit/tests-and-benchmarks` from f51374b to a state containing `fable/todo-bugs`, `fable/demo-files` and
`fable/dec11-bugs`, with every item seen working in the running app.
**Owner:** Home (merges, live checks). Office: conflict help on request, fixes for failed checks on new `fable/*` branches.

- [ ] Record the 12 Dec demo result in issue #2 and close it; tag the demo build (`demo-2026-12-12` on f51374b, proposed) so it can be reinstalled.
- [ ] Merge `fable/todo-bugs` commit by commit (Shad's stated method, issue #5), `npm test` + `src/dash2/test` after each. Expect 0 fail, 0 todo with Ollama running.
- [ ] Issue #5 live checks: chat "open BLC" opens Quick Portal on BLC; 3 wrong PINs → quit → relaunch still locked; Connect Gmail → close tab → Connect again without "Port 3000 is in use". Close #5 with the merge commit.
- [ ] Merge `fable/demo-files`; run `node scripts/make-demo-files.js`; confirm Q5 has no "End of paper" footer.
- [ ] Merge `fable/dec11-bugs`. Resolve conflicts in `src/main/main.js`, `src/modules/ai/module-router.js`, `src/modules/email/email-backend.js` by keeping both sides' behaviour; docs conflicts: keep both entries. Full suites after the merge.
- [ ] Confirm the 4 converter-absent failures are gone after the merge (BL12) and note on the home PC whether the 5 `src/dash2/test` file-path tests pass there; write the 5 test names into issue #7.
- [ ] Quit FacultyMind fully (tray, hands sidecar), restart, then run issue #7 live checks 1–21 in order; one pass/fail line per check in the issue, no inbox content.
- [ ] Run issue #3 items 1–10 (Gmail reconnect with the send scope first); reply pass/fail; close #3.
- [ ] Each failed check → its own `fable-task` issue with the exact sentence said or typed; fix needs a test through the real entry point (not an injected DB), per the ER1 lesson.
- [ ] Dark mode: Shad captures one screenshot per broken spot (kept out of git); Office fixes from descriptions in the issue.
- [ ] Re-sweep every screen (FRD A13) in light and dark after the merges: SET-UI moved every Settings block; check at 1366 px width.

**Acceptance:** integration head contains all three branches; home PC `npm test` 0 fail / 0 todo and `src/dash2/test` 0 fail, twice in a row; issues #3, #5, #7 closed with per-item results.
**Risk:** a merge conflict silently drops one side in `module-router.js` (both branches add routing rules). Mitigation: the DEMO-CORPUS suites and `dec11-live-bugs.test.js` must pass after the merge; if a suite count drops, stop and diff.

### WS-B. Open bugs and todo tests

**Scope:** everything OPEN in §1.4 that is a defect. No behaviour additions.
**Owner:** Office writes fix + test on `fable/post-demo` (proposed name), one bug per commit with the ID in the message; Home merges and live-checks.

- [ ] OFFLINE-1 (issue #6.1): Claude (my login) detects offline/CLI failure in ≤ 5 s and answers from the local model, telling the user once. Fake-offline test. Live: Wi-Fi off, type "hey" → local answer.
- [ ] CHAT-EXPORT (#6.2): rules + handlers for "export the BAETE report for <course>" and "show the weak CLOs for <course>" typed in chat (navigate to ShadSync, trigger or offer the button). Test through `module-router`.
- [ ] LOCAL-CHAT-PROMISES (#6.3): local general-chat system prompt forbids "I will query/fetch/proceed"; points to the button or the exact command. Test on the prompt text + one recorded-answer check on Home.
- [ ] LOCAL-RELOAD (#6.4): background model load at app start, one `num_ctx` everywhere (three Bloom's calls still use 8192: `blooms-engine.js` lesson plans and the two full-AI fallbacks, per ROADMAP), `keep_alive`. Timing line added to `laptop-check:full`. Target ≤ 2 s warm first reply (issue #6).
- [ ] EXPLAIN-DUP (#6.5): strip "Actions: …" from the "why" text in explain post-processing; fact-check untouched. Unit test.
- [ ] BUG-SY2: Syllabus Doctor "aligned" with no matching week. Fix only if it can be done with a rule that is not keyed to one course (QUALITY rule 4); otherwise list in known limitations.
- [ ] BUG-EM5: Shad checks the Google OAuth consent screen mode; see decision D5.
- [ ] S8 (OAuth `state` parameter) and S9 (per-install salt for `portable-config.js`): small, testable; do both. S9 changes how an existing `portable.enc` is read → copy-first rule applies if one exists on Shad's machine.
- [ ] S10: `npm audit --omit=dev` on the integration head; upgrade only what has a non-breaking fix and passes the suites; list the rest in the security statement.
- [ ] S11: confirm the Google OAuth creds are in the keychain, then delete root `.env` (Working Rule 3).
- [ ] The 5 `src/dash2/test` file-path tests: if they pass on Home and fail on Office, make them path-independent or skip with a stated reason; if they fail on Home too, they are bugs → fix.
- [ ] "paste the link" voice failure: re-test after DH-LINK; log the exact words if it persists.
- [ ] `keys.text` retype default and the `startMic` race (FRD 10.2): leave unless seen live; list as known limitations.
- [ ] About 20 DASH texts that still say "Claude Code" (ROADMAP 2026-12-08 Low): text-only change, guard test in `dash2-naming.test.js`.
- [ ] Issue #6 items 6–8 (CLARIFY, TEACH-ME, MEMORIES): **deferred to after 26 Dec** (feature freeze); see D3.

**Acceptance:** §1.4 has no open defect without either a merged fix + test or a line in `docs/KNOWN-LIMITATIONS.md`; BUGLOG shows 0 OPEN at HIGH/CRITICAL.
**Risk:** LOCAL-RELOAD touches model loading on the hero path. Mitigation: merge it before 17 Dec, re-run `laptop-check:full` before and after; revert if the warm flow gets slower.

### WS-C. Accuracy

**Scope:** measure every QUALITY.md component on data the engine was not tuned on; improve Bloom's within the eval rules; never quote an unmeasured number.
**Owner:** Shad labels (Home, private folder). Office: rule work on the public synthetic dev split and eval harness changes. Home: runs `npm run eval` (needs Ollama) and anything reading `eval/data/private/`.

- [ ] Shad labels ~50 questions from `label-these.csv` (and/or the collected department papers); a colleague double-labels ~20; files stay in gitignored `eval/data/private/`. Record rater agreement (exact and ±1).
- [ ] Before any tuning: fix a seed and split the teacher-labelled set dev/test (QUALITY rules 2–3); commit only the seed and the item counts, never the questions if they could identify a paper Shad does not own.
- [ ] Baseline run: engine vs teacher labels on the test part: exact, ±1, accuracy at high confidence vs flagged, flag rate, ambiguous items excluded and listed (QUALITY rules 5–6).
- [ ] Rule work on dev only, no rule keyed to a question, paper or course. Stop rule (proposed): two consecutive rule rounds that do not move the teacher-label dev score → stop and go to E5-fallback.
- [ ] Re-run the model comparison on the teacher labels only if time allows (medium items: rules vs qwen); the 2026-11-28 result kept medium on rules.
- [ ] `npm run eval` on the code-freeze commit and again on the build of record; `eval/REPORT.md` committed with the commit id. Add the explanation fact-check (existing `explain-check` + scenarios in `eval/data/explain-*.json`) to the eval run so E8 appears in the report; this is measurement, not a feature.
- [ ] CLO mapping: from each pilot session record "CLO suggestions accepted unchanged / total" (FRD 12.2). Course outlines (CLO statements, CLO→PLO map) are still not provided; without them state "not measured against a teacher map".
- [ ] Syllabus Doctor: run on one real course outline if a pilot teacher brings one (text only, no student data); record gaps confirmed/false by the teacher.
- [ ] Question extraction on real papers: record per pilot paper "questions split correctly / total".
- [ ] KB clean-up on the real DB (`scripts/kb-cleanup-import.js`): copy run is done; needs Shad's OK (D8) before pilots so unchecked KB rows cannot influence levels on his machine (they already never decide a level since e6f6cb3).
- [ ] Update "Numbers we can stand behind" in `docs/DEMO-SCRIPT.md` from `eval/REPORT.md` on 22 Dec.
- [ ] LoRA fine-tune of qwen: **after 26 Dec** (ROADMAP "After the MVP"; needs labelled data and a rented GPU).

**Acceptance:** `eval/REPORT.md` on the build-of-record commit has a row for every QUALITY.md component with result, n and pass/fail or "not measured: reason"; the deck quotes only those rows.
**Risk:** 90% Bloom's is not reachable in two weeks (67.7% → 90% on real questions; rules did not transfer before). Fallback is E5-fallback: confidence flags, one-click correction, honest figure.

### WS-D. Security and privacy

**Scope:** close what can be closed safely, decide SQLCipher, and write a statement that claims only what tests show.
**Owner:** Office for code + tests + documents; Home for checks on the installed build and anything touching the real DB.

- [ ] **SQLCipher decision (D2).** Recorded status: blocked (BUG-002), "Revisit SQLCipher after Dec 26" (ADR-002). Recommended: keep that decision. Whole-file encryption means re-keying the real DB (Working Rule 2) and swapping the native SQLite module that every packaged build depends on, inside the two weeks where the installer must become stable.
- [ ] **Fallback if it stays blocked (the plan of record):** (1) state exactly what is encrypted (student name, ID, enrollment number, vault items, email memory: AES-256-GCM per field, HKDF subkeys, key in Windows Credential Manager) and what is not (marks values, course/CLO data, schedule, lesson log, settings: FRD 8.2); (2) marks rows carry no readable identifier because the identifiers beside them are ciphertext: verify this on a copy with DB Browser and keep one screenshot of seeded demo data for the deck; (3) recommend Windows device encryption/BitLocker on teacher laptops in the user guide (proposed); (4) PIN lock + IPC refusal while locked (S6) + persisted lockout (A1 after merge).
- [ ] Optional spike, only if 13–17 Dec finish early and never on the real DB: try a SQLCipher-compatible build of better-sqlite3 on a COPY, timeboxed to 3 hours (proposed). Outcome goes into ADR-002 as evidence for January, not into the build of record.
- [ ] Key storage: re-run SECURITY.md §3 greps (`process.env`, literals, `sk-`, `AIza`) on the integration head; confirm keytar holds the student-data key, vault key, Gmail tokens; confirm the recovery-file flow from the S1 work still imports on a second machine (needed for pilots and the laptop transfer).
- [ ] PII-leak tests: `pii-guard.test.js`, `pii-leak.test.js`, `email-log-privacy.test.js`, cloud-call scan green on the build of record. Add a test for any new cloud-bound path introduced by EM7/EMAIL-CAT on `fable/dec11-bugs` (EMAIL-CAT states bodies go to the local model only: assert it).
- [ ] Privacy exceptions (FRD 10.2): for each of the four (DASH's own Claude calls, Hands screenshots, email classifier first line, chat-mic audio) decide before 19 Dec: fix, switch off by default in the competition build, or state it (D4). Recommended: student-looking mail sorted by rules only (already proposed in ROADMAP 2026-12-07); the other three stated plainly and shown as opt-in.
- [ ] DevTools: on the **installed** build press Ctrl+Shift+I and check the menu; `window-guards.test.js` green. Record the result in the security statement.
- [ ] Run `.claude/SECURITY.md` sections 1–8 once on the build of record; tick the file in the same commit as the statement (the checklist has not been re-run this sprint: BRD BR-09).
- [ ] Opus QA items that were stopped (ROADMAP 2026-12-08): `prepareWebview` / `home:*` trust / `executeJavaScript` injection / `presetIntent`; global shortcut clashes. Read-only review by Office; findings become issues; fix only HIGH.
- [ ] Write `docs/SECURITY-STATEMENT.md` (one page): data map, what is encrypted, what is not, what can leave the device and when, how it is tested, known gaps (BUG-002, exceptions, unsigned installer, `npm audit` remainder). Wording rule from DEMO-SCRIPT: never "every cloud call is redacted", never "all data encrypted".
- [ ] Qualify the DASH identity line "Student names and IDs never leave this laptop" to match the statement (FRD 10.3 #13).

**Acceptance:** E14 and E15; every sentence about security in the deck maps to a line in the statement.
**Risk:** a judge opens the `.db` file and sees marks in plain text. Mitigation: say it first, on the slide, with the January plan.

### WS-E. Packaging and provisioning

**Scope:** one installer that a teacher can run on a machine that never had FacultyMind, with the hero flow working offline at first run.
**Owner:** Home builds (`npm run build:win` needs `vendor/offline` and the DASH resources fetched by `scripts/fetch-dash2-resources.js`; neither exists on the office PC). Office: build-config review, `.claude/TRANSFER.md` rewrite.

- [ ] RC1 build from the integration head after WS-A: `npm run build:win` → `build/FacultyMind-Setup-<version>.exe`. Record size and SHA-256. Version string: decide (D9); `package.json` says 1.0.0.
- [ ] Confirm the `--check` step of `fetch-dash2-resources.js` passes and `resources/win/hands.ps1` equals the source copy (a test checks it); DICTATION-DUP and DASH-FRONT need the rebuilt installer to take effect.
- [ ] Converter: the recorded decision is **not** to bundle the 685 MB `converter.exe` (fac1c5f: Word read in-process; BL4: PDF text layer; BL12: plain text). On the clean machine verify each input type without it: text-layer PDF, DOCX with tables, `.txt`, photo (OCR from bundled data).
- [ ] Clean-machine install (FRD A15): a second PC or a fresh Windows user account that never had FacultyMind, Node or build tools. Install → first launch with **network off** → set PIN → demo course present → hero flow with the Desktop demo files → BAETE PDF opens. Note every prompt (SmartScreen, VC++ redistributable from `assets/installer-extras.nsh`, firewall).
- [ ] Ollama + model on the competition laptop: Ollama installed, `ollama list` shows `qwen2.5:3b-instruct`, service starts with Windows or is started by the app (W6: "Ollama on demand, stopped at quit if DASH started it": verify in the installed build). Remove unused models to free disk/RAM.
- [ ] Pilot kit (proposed): USB stick with the installer, the Ollama installer and the model files so a teacher's laptop needs no large download; a one-page install sheet. Check Ollama's licence terms before redistributing its installer; otherwise the teacher downloads it once.
- [ ] First run without Ollama: confirm the recorded fallback (Bloom's from rules in < 1 s, code-written explanation) and that the UI says the local model is missing and how to get it, instead of failing silently.
- [ ] Offline voice assets: Parakeet (~490 MB) and Kokoro are downloaded on first use; pre-download on the competition laptop (ROADMAP 2026-12-08 "Shad later") and verify with network off.
- [ ] Signing: no certificate is configured. Decide D6. If unsigned: document the SmartScreen "More info → Run anyway" step in the install sheet; note that the DASH vision-model prompt was specified for a signed installer only (W6) and confirm what the unsigned build does.
- [ ] Portable mode / laptop transfer: rehearse the real path once: build → install on the laptop → import the demo DB or use the seeded demo → restore the key via the recovery file → hero flow. Rewrite `.claude/TRANSFER.md` to the path that worked (it still asks for three cloud API keys and an 80–150 MB installer).
- [ ] Uninstall/reinstall check: uninstall keeps or removes `%APPDATA%` data? Record the behaviour (not recorded) and put it in the user guide.
- [ ] Build of record (22 Dec): built from a tagged commit, SHA-256 written into `docs/RELEASE-NOTES.md` (proposed file), installed on the competition laptop by the same steps as the clean-machine test.

**Acceptance:** E13; the same installer file (hash-identical) is on the competition laptop, the USB stick and the second machine.
**Risk:** the installer breaks DASH (PowerShell helpers, sherpa-onnx DLLs and voice workers must sit outside `app.asar`: `electron-builder.yml` asarUnpack). Mitigation: RC1 on 15 Dec, not 22 Dec; a DASH smoke list (push-to-talk, dictation, "open the browser", "copy the link") is part of every installed-build check.

### WS-F. Performance and reliability

**Scope:** numbers on the competition laptop for every claim; no regression against BENCHMARKS.md; behaviour under 8 GB pressure known and stated.
**Owner:** Home (all measurements). Office: only code changes with a before/after measured by Home.

- [ ] `npm run bench` on the dev machine at the integration head after WS-A; compare with BENCHMARKS.md baseline (launch 1.29 s warm / 6.1 s first; app memory ~1.3 GB; ShadSync 0.24 ms; CLO mapper with KB 8.4 ms). Append a dated section to BENCHMARKS.md; investigate any figure > 20% worse (proposed threshold).
- [ ] Competition laptop: which machine it is and its RAM are **not recorded** in one place (the 8 GB runs name a 7.75 GB laptop; the 11 Dec rehearsal says "presentation laptop"). Write model, RAM, Windows build into `docs/RELEASE-NOTES.md`.
- [ ] `npm run laptop-check:full` on the competition laptop: after a reboot, qwen first, Chrome + Word open; then with nothing else open. Compare with 50.6 s / 107.8 s / 0.09 GB free / paging 4,607/s (2026-12-06). Repeat after LOCAL-RELOAD is merged.
- [ ] Decide and write the stage memory rule from those numbers (for example: close the browser before the hero flow) and the stated minimum spec for teachers (8 GB with other apps closed, or 16 GB recommended: from data, not guessed).
- [ ] Explanation time on 8 GB (42.5 s of the 50.6 s): the recorded plan is shorter output + progress text. Shorter output is a prompt/schema change → re-run the 8 explanation scenarios and `explain-topics.js` (must stay 8/8 and 6/6).
- [ ] Progress messages for the model load and the explanation wait (FRD NFR-13). UI text only.
- [ ] Soak (E18, proposed): installed build, 2 hours: 10 hero flows spaced out, app idle between, lock/unlock twice, sleep/resume once. Log working set every 10 min, check `crash.log`, confirm no duplicate reminders or stacked listeners (SCH-DUP class of bug).
- [ ] Idle check: DASH overlay CPU (recorded ~1.8% of a core) and no background AI calls when the background assistant is off (C1 fix merged).
- [ ] `crash.log` grows without bound (STATUS §5 Low): confirm it holds no student data or email content; cap its size only if trivial, else list it.
- [ ] Kill-Ollama drill (FRD A2) on the installed build: flow still finishes.

**Acceptance:** E1, E2, E17, E18 recorded with date, commit and machine in BENCHMARKS.md / RELEASE-NOTES.
**Risk:** the laptop pages during the explanation and the flow exceeds 60 s on stage. Fallback: warm the model before going on (DEMO-SCRIPT checklist), close other apps, and use the recorded configuration D1; the backup video exists.

### WS-G. DASH voice

**Scope:** the current DASH set only, working on the competition laptop from the installed build; a defined behaviour when the network is poor or absent.
**Owner:** Home (live voice cannot be tested on Office). Office: rule fixes from exact failed sentences.

- [ ] Calibration first: run DEMO-CAL on the competition laptop with the microphone that will be used on stage (live check 19). Record "N of 24 heard exactly".
- [ ] Demo corpus live, in the recorded order (live check 18): schedule → reminder → new email? → reply to the last email → open the browser → YouTube → click a video → copy the link → save in the vault → what link saved → File Explorer open/close → Google search. Three full passes; every failed sentence goes verbatim into `tests/fixtures/demo-commands.js` and the rule is fixed with the corpus suites green.
- [ ] Dictation (live checks 20, issue #3 item 8): Ctrl+Win into Notepad, a browser field and the FacultyMind chat box; each line once; DICT-WINS takeover during a spoken answer.
- [ ] Reminders as spoken (live check 21) and class-relative reminders (check 3).
- [ ] Hands on the hotspot: 10 trials each of "click on the first video" and one search task on the phone hotspot (proposed count); record success and seconds. Stage rule (proposed): a Hands command is shown only if ≥ 9/10 succeed on the hotspot on two different days; otherwise the voice demo uses reflex/rule commands only.
- [ ] Offline story, verified not assumed. With Wi-Fi off on the installed build check each row and write the result in the user guide:
  speech-to-text (local Parakeet once downloaded); FacultyMind commands by rules (schedule, reminders, vault, weak CLOs, BAETE export); app open/close and window commands (reflex rules, no key); Claude-backed thinking → local qwen fallback (W6, plus OFFLINE-1 fix for typed chat); Hands/screen tasks → one clear "needs internet" line (the vision model is optional and was not installed in any recorded run).
- [ ] FastRoute key: the reflex layer runs on rules without it and the corpus suites test that path. Decision D7 (recommended: stay on rules; no new key, no new cloud path before the event).
- [ ] Name pronunciation and "bring up <app>" (issue #3 items 9–10).
- [ ] Stage script for voice: max commands, exact words, and the skip rule if the hotspot is flaky (recorded stage rules of 11 Dec); update `docs/DEMO-SCRIPT.md`.
- [ ] Hands sidecar hygiene: full quit and restart before every test session (ROADMAP 2026-12-09 note).

**Acceptance:** three consecutive full passes of the voice order on the competition laptop from the installed build, on two different days; offline table filled in with observed results.
**Risk:** venue noise and a different microphone undo the calibration. Mitigation: calibrate with the stage microphone; rehearse once in a noisy room; voice is the first thing cut from the stage (cut list).

### WS-H. Validation with real teachers

**Scope:** the first real users. Evidence for judges that the hero flow works for someone who is not the developer, without any student data leaving that teacher's machine.
**Owner:** Shad in person. Office: prepares the script, consent sheet and result sheet.

- [ ] 13–14 Dec: invite 5 DIU teachers to get 3 (proposed), preferably teaching a course with an accreditation file due; ask each to bring one past question paper and, for the on-their-own-laptop session, a marks sheet in the CIA layout. Working days at DIU: Sun–Thu; 16 Dec is a public holiday.
- [ ] Two session formats (proposed):
  **Session A (20 min, Shad's laptop, from 15 Dec):** the teacher's own question paper only (no student data) + the synthetic demo marks sheet. Captures Bloom's agreement, extraction quality, first-use confusion. No installer needed.
  **Session B (40 min, the teacher's own laptop, from 17 Dec):** install from the pilot kit, the teacher's own paper and own marks sheet, full hero flow to the BAETE PDF. Student data stays on that laptop; Shad does not copy, photograph or export it.
- [ ] Script (FRD 12.2 tasks T1–T4): T1 map the paper to Bloom's levels and CLOs, correct what is wrong; T2 import the marks sheet; T3 read attainment and the explanation; T4 export the BAETE PDF. Shad does not touch the keyboard; he notes where the teacher hesitates.
- [ ] Consent sheet (one page): what the app stores and where; that nothing is uploaded; that only timings, counts and survey answers are recorded; permission to quote (named, anonymous or not at all); permission for a photo of the session without the screen content. The teacher keeps a copy.
- [ ] Data handling rules: provider set so that student-data tasks are local-only (they are by design; confirm in Settings before starting); Wi-Fi off during Session B as a demonstration; question papers are taken for the label set only with explicit permission and go to `eval/data/private/`; no student data in any note, issue or commit.
- [ ] Result sheet per session (no student data): time per task; baseline "how long does this take you today" (self-reported, labelled as such); Bloom's levels changed by the teacher / total; CLO suggestions accepted unchanged / total; questions split correctly / total; explanation usefulness 1–5 and factual errors found (target 0); crashes or dead controls; "would you use it for your next accreditation file" yes/no/with changes; one sentence in their words.
- [ ] Every bug found → `fable-task` issue the same day; only pilot-blocking ones are fixed before the build of record.
- [ ] 22 Dec: aggregate into `docs/PILOT-RESULTS.md` (counts and quotes with permission only) and the validation slide: n teachers, n papers, n questions, median times, agreement figures, with the baseline labelled self-reported.
- [ ] Ask one head of department or programme coordinator for a 10-minute conversation on a department licence (E21); record the outcome in one line.

**Acceptance:** E16; `docs/PILOT-RESULTS.md` contains only measured figures; consent sheets kept on paper by Shad.
**Risk:** no teacher is free in exam/holiday weeks. Fallback: Session A only with whoever is reachable (even one teacher); capstone team members as non-developer first users are reported as such, never as "teachers".

### WS-I. Commercialisation and pitch

**Scope:** the 5-minute demo + 3-minute Q&A (DEMO-SCRIPT), deck, poster, backup video, a pricing hypothesis.
**Owner:** Shad; Office drafts text.

- [ ] Positioning slide against generic chatbots, each point backed by the product: (1) works offline on an 8 GB laptop, student data never sent to a cloud model; (2) attainment maths is code, 100% against hand-computed references, not model output; (3) every explanation number is fact-checked, with a code-written fallback; (4) knows the BAETE artefacts: CLO/CO/PO attainment, Bloom's per question, the report PDF; (5) confidence flags and one-click correction, human approval before any send or file action.
- [ ] Pricing hypothesis (BRD §11, "proposed, not validated"; figures "to be set after the pilot"): free local tier; per-department licence sold around the accreditation season; university licence later. Put one concrete figure on the slide only as a hypothesis to test (proposed), derived from the pilot's time-saved numbers × courses per department; label it as such.
- [ ] Deck (8–10 slides, proposed): problem → live demo → how it works (rules + local model + fact-check) → privacy/security (from the statement, with the gaps) → accuracy (from `eval/REPORT.md`, with n) → validation (from PILOT-RESULTS) → business model → roadmap after Dec 26 → ask (pilot departments at DIU).
- [ ] Update `docs/DEMO-SCRIPT.md`: the hero flow uses the **CLO Mapper** tab (rehearsal finding), the provider decision D1, the stage voice rules, the re-counted test totals, the competition-laptop timings.
- [ ] Q&A sheet: extend "Likely questions" with: why not SQLCipher yet; what goes to the cloud and when; what the Bloom's figure means; who has used it; what it costs; what happens without Ollama.
- [ ] Poster (size and format required by the Congress: **not recorded**; ask the organisers by 15 Dec): pitch line, hero-flow diagram, three measured numbers, privacy line, QR to the repo.
- [ ] Backup video: one clean hero flow on the build of record (screen + voice-over, under 90 s), plus one voice-demo take; stored on the laptop and a USB stick; playable offline.
- [ ] Congress logistics: submission form, slot length, projector/audio, internet at the venue, table for the poster: **not recorded**; confirm by 17 Dec.
- [ ] Before judges look at the repo: update the default branch (D10).

**Acceptance:** dress rehearsal 2 runs the final deck inside 5:00 with the build of record; every number on a slide has a source line in the speaker notes.
**Risk:** a claim on a slide outruns the evidence (the 90% figure, "all data encrypted", "used by teachers"). Mitigation: NFR-20 review of every slide on 23 Dec against the three source files.

### WS-J. Documentation

**Scope:** what a judge or a pilot teacher reads. All in the public repo, so no student data, inbox content, keys or screenshots of real profiles.
**Owner:** Office writes; Home checks steps against the installed build.

- [ ] Root `README.md` (none exists): what it is, the pitch line, hero flow in five steps with screenshots of the seeded demo course only, install (installer + Ollama + model), run from source, tests/eval/bench commands, privacy summary, licence, link to the docs below.
- [ ] `docs/USER-GUIDE.md`: first run and PIN; hero flow step by step (CLO Mapper tab, marks sheet layout the importer accepts, confirming CLOs, reading the explanation, export); correcting a Bloom's level; what "please confirm" means; backup/export and the key recovery file; DASH basics (talk key, dictation key, calibration); what works offline (table from WS-G).
- [ ] `docs/PRIVACY.md`: plain-language version of the security statement for teachers: what is stored, where, what is encrypted, what can go to a cloud provider and how to keep everything local, how to delete data.
- [ ] `docs/SECURITY-STATEMENT.md` (WS-D).
- [ ] `docs/KNOWN-LIMITATIONS.md`: BUG-002; Bloom's measured accuracy; photo OCR on phone pictures (best 64% end to end, `eval/OCR-BAKEOFF.md`); 8 GB behaviour with other apps open; Windows only (macOS untested); DIU Teachers Portal screens are a demo stand-in; Hands needs internet; unsigned installer; every MEDIUM/LOW left open from §1.4. Replace the outdated BUGLOG LIMIT list by reference, not by editing history.
- [ ] `docs/RELEASE-NOTES.md`: build of record commit, installer hash, test totals, eval commit, machine used.
- [ ] Doc drift that would embarrass in front of judges: `.claude/TRANSFER.md` (WS-E); `docs/DEMO-SCRIPT.md` numbers; STATUS.md header note; the items in the appendix. Fix in the files' own next session update, not in this plan.
- [ ] Repo hygiene (public): review the tracked root files (`crash-log.txt`, `crash-log2.txt`, `debug-output.txt`, `debug-output2.txt`, `test-ocr*.mjs`, `test-mapper.js`, `switch_model.js`, `C:Users…proposal_text.txt`, `scripts/_fix-*.js`) for anything personal; remove from the tree what is not needed (Shad's explicit OK first: "never delete working code without instruction"). Confirm `bugs/` is ignored.
- [ ] End-of-session rule 6 stays in force every day: `npm test`, commit, STATUS.md fixed/open, ROADMAP.md NEXT UP.

**Acceptance:** a person who has never seen the project installs and completes the hero flow from README + USER-GUIDE alone (one pilot teacher in Session B is the test).
**Risk:** documentation slips to the last night. Mitigation: README and KNOWN-LIMITATIONS are drafted by Office during 13–16 Dec while Home is merging; only numbers are filled in later.

---

## 4. Day-by-day schedule, 13–26 Dec

### 4.1 Freezes

| Freeze | Date | Rule |
|---|---|---|
| Feature freeze | In force (CLAUDE.md) | Nothing new outside the hero flow and the current DASH set. Items already built on `fable/dec11-bugs` (ROUTINE-1, TIME-FMT, SET-UI, EM7, KB-PDF) stay only if they pass their live check by 16 Dec; a failing one is hidden or reverted, not extended. |
| Code freeze | **Sat 19 Dec, end of day** (recorded in ROADMAP.md "After the sprint") | After it: only fixes for a demo-blocking or pilot-blocking bug, each with a test through the real entry point, on a `fable/*` branch, full suites on Home, live check, one line in BUGLOG. No prompt, rule or model-setting changes on the hero path. |
| Build of record | **Tue 22 Dec** (proposed) | Installer built from a tagged commit; hash recorded. After it nothing in `src/`, `resources/`, `package*.json` or `electron-builder.yml` changes. Allowed: `docs/`, deck, poster, demo files, laptop configuration. A rebuild happens only for a hero-flow blocker, and then the clean-install test and a full dress rehearsal are repeated on the new build. |
| Laptop freeze | **Fri 25 Dec** (proposed) | No installs, Windows updates paused, no setting changes after the evening checklist. |

### 4.2 Overview

| Date | Objective | Main workstreams | Risk level |
|---|---|---|---|
| Sun 13 | Debrief; merge #5 and demo-files; start recruiting | A, H | High (merge) |
| Mon 14 | Merge `fable/dec11-bugs`; live checks 1–21 | A, G | High (merge) |
| Tue 15 | RC1 installer + clean-machine install; first Session A | E, H | High (packaging) |
| Wed 16 | Issue #6 bugs merged; laptop performance; labels done | B, F, C | Medium |
| Thu 17 | First Session B on a teacher's laptop; Bloom's baseline on teacher labels | H, C | High (real user) |
| Fri 18 | Accuracy work; security checklist; eval run | C, D | Medium |
| Sat 19 | Security statement; docs; re-sweep; **code freeze**; RC2 | D, J, E | Medium |
| Sun 20 | Pilot sessions 2–3 on RC2; soak test | H, F | Medium |
| Mon 21 | Pilot-blocker fixes; **dress rehearsal 1** | B, I | Medium |
| Tue 22 | **Build of record**; clean install; full acceptance pass | E, all | High |
| Wed 23 | **Dress rehearsal 2**; backup video; deck/poster final | I, G | Low |
| Thu 24 | Buffer 1 (slip absorption); print | — | — |
| Fri 25 | Buffer 2; laptop preparation; laptop freeze | E, G | Low |
| Sat 26 | Congress | — | — |

### 4.3 Daily blocks

**Sun 13 Dec — objective: the integration branch contains the todo-bug fixes; teachers invited.**
- [ ] Home: write the demo result into issue #2 (§1 fill-in line); close #2; tag the demo build.
- [ ] Home: merge `fable/todo-bugs` commit by commit, suites after each; issue #5 live checks; close #5.
- [ ] Home: merge `fable/demo-files`; regenerate the demo files.
- [ ] Shad: send the pilot invitations (WS-H); answer decisions D1–D4.
- [ ] Office: start `fable/post-demo` with CHAT-EXPORT, LOCAL-CHAT-PROMISES, EXPLAIN-DUP (unit-testable); draft README and KNOWN-LIMITATIONS.
- End-of-day check: `npm test` 0 fail / 0 todo on Home; converter-absent failures gone; STATUS/ROADMAP NEXT UP updated.

**Mon 14 Dec — objective: every 11 Dec fix seen live or filed as failing.**
- [ ] Home: merge `fable/dec11-bugs` (conflicts: `main.js`, `module-router.js`, `email-backend.js`); suites twice.
- [ ] Home: full quit/restart; issue #7 live checks 1–21; issue #3 items 1–10; pass/fail lines in the issues.
- [ ] Home: note the 5 `src/dash2/test` file-path test names and whether they pass at home.
- [ ] Shad: dark-mode screenshots (kept out of git); begin labelling the ~50 questions.
- [ ] Office: OFFLINE-1 and LOCAL-RELOAD on `fable/post-demo`; fixes for failed live checks as they are filed.
- End-of-day check: issues #3 and #7 each have a result line per item; failed items exist as `fable-task` issues; suites green.

**Tue 15 Dec — objective: an installer that works on a machine that is not Shad's.**
- [ ] Home: `npm run build:win` (RC1) from the integration head; record size + hash.
- [ ] Home: clean-machine install, first run offline, hero flow, DASH smoke list, Ctrl+Shift+I check (WS-E).
- [ ] Home: install RC1 on the competition laptop; Ollama + `qwen2.5:3b-instruct` present; voice models pre-downloaded.
- [ ] Shad: Session A with the first available teacher (own question paper, demo marks).
- [ ] Shad: ask the Congress organisers for poster format, slot length, venue internet.
- [ ] Office: S8, S9, DASH text sweep; TRANSFER.md rewrite draft; consent + result sheets.
- End-of-day check: hero flow passes on the clean machine from RC1, or each packaging failure is an issue with the exact error text.

**Wed 16 Dec (public holiday) — objective: rehearsal bugs gone; laptop numbers known.**
- [ ] Home: merge `fable/post-demo` (issue #6 items 1–5, S8/S9); live: Wi-Fi off "hey" → local answer ≤ 5 s; typed "export the BAETE report for ICE301" works.
- [ ] Home: `npm run bench`; `laptop-check:full` on the competition laptop before/after LOCAL-RELOAD; append to BENCHMARKS.md.
- [ ] Home: DEMO-CAL + first full pass of the voice order on the competition laptop.
- [ ] Shad: finish labelling; colleague double-labels ~20; feature-freeze verdict on ROUTINE-1 / TIME-FMT / SET-UI / EM7 / KB-PDF from Monday's live checks (keep or hide).
- [ ] Office: explanation fact-check row in the eval run; fixes from Tuesday's packaging issues.
- End-of-day check: issue #6 items 1–5 closed or each has a stated reason; warm hero flow < 60 s on the laptop recorded with the commit id.

**Thu 17 Dec — objective: one teacher completes the hero flow on their own laptop.**
- [ ] Shad: Session B #1 from the pilot kit (RC1 or a rebuilt RC1b if Tuesday found blockers); result sheet filled; issues filed the same evening.
- [ ] Home: Bloom's baseline on the teacher-labelled test part (exact, ±1, confident/flagged, flag rate, rater agreement).
- [ ] Home: Hands-on-hotspot trials, day 1 (10 each).
- [ ] Office: rule work on dev only if the baseline shows a pattern; privacy-exception changes decided in D4.
- [ ] Confirm Congress logistics.
- End-of-day check: E16 minimum (1 teacher) met or the next slot is booked; Bloom's baseline written into ROADMAP NEXT UP (figure, n, raters).

**Fri 18 Dec — objective: accuracy and security measured on the near-final code.**
- [ ] Home: second Bloom's round (dev only), then the test split once; `npm run eval` full.
- [ ] Office + Home: SECURITY.md sections 1–7 run; PII tests + cloud-call scan; `npm audit --omit=dev` triage (S10); S11 `.env` removal after keychain check.
- [ ] Office: read-only review of the stopped Opus QA items; file findings.
- [ ] Home: SY2 decision (fix or list); second voice pass; dictation checks in three targets.
- End-of-day check: `eval/REPORT.md` regenerated; the E5 vs E5-fallback call is made and written down.

**Sat 19 Dec — objective: code freeze on a build that passes everything known.**
- [ ] Office: `docs/SECURITY-STATEMENT.md`, `docs/PRIVACY.md`, `docs/USER-GUIDE.md` drafts complete; DASH identity line qualified.
- [ ] Home: re-sweep of every screen, light + dark, 1366 px (FRD A13); FRD scenarios A1–A14 on the dev run.
- [ ] Home: merge the last fix branches; suites twice; **code freeze at end of day**; build RC2; install on the competition laptop and the second machine.
- End-of-day check: E10, E11 hold on the freeze commit; RC2 hash recorded; list of everything still open written into `docs/KNOWN-LIMITATIONS.md`.

**Sun 20 Dec — objective: pilot evidence from at least two more teachers; stability under time.**
- [ ] Shad: Session B #2 and #3 (or Session A if the teacher has no laptop available) on RC2.
- [ ] Home: 2-hour soak on RC2 (WS-F); Hands-on-hotspot trials, day 2.
- [ ] Office: deck text, Q&A sheet, poster text; pilot-blocker fixes only if filed.
- End-of-day check: result sheets complete; soak log shows no crash and memory growth inside the limit; any pilot blocker has an issue and an owner.

**Mon 21 Dec — objective: dress rehearsal 1.**
- [ ] Home: merge pilot-blocker fixes only (freeze rule), suites, RC3 only if something merged.
- [ ] Shad: **dress rehearsal 1** on the competition laptop, installed build, Wi-Fi off for the hero flow, hotspot for voice, timed against the 5:00 script, with someone asking the Q&A sheet questions. Issue #2 template for the report.
- [ ] Kill-Ollama drill and a forced-restart drill (app closed mid-flow → reopen → data intact).
- End-of-day check: rehearsal report written; every failure is either fixed tomorrow morning before the build of record or cut from the stage script.

**Tue 22 Dec — objective: the build of record exists and is installed.**
- [ ] Home: suites twice; `npm run eval`; tag the commit; `npm run build:win`; hash into `docs/RELEASE-NOTES.md`.
- [ ] Home: clean-machine install of that exact file; install on the competition laptop; FRD A1–A16 once; SECURITY.md §8.
- [ ] Shad: `docs/PILOT-RESULTS.md`; validation and accuracy slides from the measured files; update DEMO-SCRIPT numbers.
- [ ] Update the default branch per D10.
- End-of-day check: E1, E3, E8, E10–E14 ticked against the build-of-record commit; installer file identical on laptop, USB and second machine.

**Wed 23 Dec — objective: dress rehearsal 2 on the build of record; backup recorded.**
- [ ] Shad: **dress rehearsal 2**, same conditions as stage, final deck; third voice pass (second day of 3/3).
- [ ] Record the backup video (hero flow + one voice take); copy to laptop + USB; play it back offline.
- [ ] NFR-20 review of every slide and the poster against `eval/REPORT.md`, PILOT-RESULTS and the security statement.
- End-of-day check: rehearsal inside 5:00 with no failure in the shown path; video plays; poster file final.

**Thu 24 Dec — buffer 1.**
- [ ] Absorb whatever slipped from 20–23 Dec (order of priority: E13, E1, E19, E16).
- [ ] Print the poster and the one-page security statement; print the stage checklist.
- [ ] README/USER-GUIDE final read on the installed build.
- End-of-day check: nothing MUST in §2 is open; if something is, 25 Dec is spent on it and nothing else.

**Fri 25 Dec (public holiday) — buffer 2 and laptop preparation.**
- [ ] No code. Laptop: Windows updates paused; Ollama model listed; voice models present with Wi-Fi off; Gmail reconnected with the send scope if email is shown (BUG-EM5: tokens may be 7-day); demo files in `Desktop\demo`; old `BAETE_Report_*.pdf` deleted; hotspot tested; chargers, adapter, USB with installer + video + deck.
- [ ] One quiet full run of the stage script. Then laptop freeze.
- End-of-day check: the DEMO-SCRIPT "Before going on stage" checklist passes once; laptop shut down charged.

**Sat 26 Dec — Congress.**
- [ ] Morning: quit FacultyMind fully (tray too), restart; `ollama list`; one warm hero run; open the CLO Mapper tab once; Wi-Fi off; hotspot ready only if voice is shown.
- [ ] On stage: clicks only for the hero flow; never type commands into chat (stage rule of 11 Dec, unless CHAT-EXPORT was verified in both rehearsals); voice per the script's skip rule.
- [ ] After: write down judges' questions and any teacher or department contact the same day.
- End-of-day check: results, feedback and contacts in ROADMAP NEXT UP; no code.

---

## 5. Risk register

| # | Risk | Likelihood | Impact | Early warning sign | Fallback |
|---|---|---|---|---|---|
| R1 | Merge of the three branches breaks routing or email paths | Medium | High | Suite count drops after a merge; a corpus suite fails; a 12 Dec behaviour changes | Merge commit by commit; on a failure stop, diff `module-router.js`; the demo build tag is reinstallable |
| R2 | 11 Dec work fails live in several places | Medium | Medium | > 5 of 21 live checks fail on 14 Dec | Fix hero-flow and stage-voice items first; hide/revert the 11 Dec features that fail (freeze rule); list the rest |
| R3 | SQLCipher stays blocked | Certain by plan (ADR-002) | Medium | — | WS-D fallback: field-level encryption stated exactly, device encryption advised, January plan on the slide |
| R4 | Bloom's stays under 90% on teacher labels | High | Medium | 17 Dec baseline < 80%; rule rounds do not move the dev score | E5-fallback: honest figure with n and raters, confidence split, one-click correction shown live; LoRA plan after Dec 26 |
| R5 | No teacher available | Medium | High | No confirmed slot by 16 Dec | Session A with any one teacher; widen to other departments; report non-teacher first users as such; say "pilot starts in January" rather than inflate |
| R6 | Competition laptop behaves differently from the test machines (RAM, GPU, antivirus, display scaling) | Medium | High | First `laptop-check:full` on 15–16 Dec is far from the recorded 50.6 s; installer prompts differ | All measurements and both rehearsals happen on that laptop; stage memory rule; backup video |
| R7 | Hotspot or venue network fails | Medium | Medium | Hands trials < 9/10; hotspot drops in rehearsal | Voice limited to rule/reflex commands that work offline (verified table), or cut voice; hero flow needs no network |
| R8 | Installer breaks DASH (helpers outside the archive, sidecar, shortcuts) | Medium | Medium | DASH smoke list fails on RC1 while it works from `npm run dev` | Fix in `electron-builder.yml` asarUnpack/extraResources before 19 Dec; otherwise show DASH from the hero path only and list it |
| R9 | Local model regressions (prompt/num_ctx/keep_alive changes, Ollama update, different model build) | Low–Medium | High | Explanation scenarios drop below 8/8; unparsed answers rise; timings jump | No hero-path prompt or setting change after 19 Dec; pin the Ollama version and model on the laptop; rules + code-written explanation fallback is always present |
| R10 | 8 GB paging pushes the flow over 60 s on stage | Medium | High | Free RAM < 0.5 GB before the flow; explanation > 40 s in rehearsal | Reboot, close everything else, warm the model; decision D1; backup video |
| R11 | A privacy claim is contradicted by a known exception | Medium | High | A slide says "never leaves" without the qualifier | Security statement is the only source for slide text; exceptions stated or switched off (D4) |
| R12 | Gmail sign-in expires again before 26 Dec | High if the OAuth app is in Testing | Low–Medium | `invalid_grant` in the Email screen | Reconnect on 25 Dec; or do not show email on stage |
| R13 | Unsigned installer blocked or distrusted on a teacher's laptop | Medium | Medium | SmartScreen / antivirus quarantine in Session B | Install sheet with the "Run anyway" step; Session A on Shad's laptop instead |
| R14 | Solo developer loses days (illness, exams, duty) | Medium | High | Two consecutive end-of-day checks missed | Buffer days 24–25; cut list in order; the 12 Dec demo build is the floor |
| R15 | A late fix after the build of record introduces a new failure | Low if the rule holds | High | Any `src/` commit after 22 Dec | Rule in §4.1: rebuild means repeat the clean install and a dress rehearsal; otherwise do not rebuild |

---

## 6. Decisions for Shad (one line each, recommended option first)

| # | Decision | Recommendation |
|---|---|---|
| D1 | Stage configuration on 26 Dec: provider "Claude (my login)" with Wi-Fi off (the configuration rehearsed on 11 Dec) or Local AI selected (what the pitch and CLAUDE.md describe)? | Local AI selected, **if** LOCAL-RELOAD is merged and both dress rehearsals pass on it; otherwise keep the rehearsed configuration and say exactly which model produced each step. |
| D2 | SQLCipher before 26 Dec? | No. Keep ADR-002 ("after Dec 26"); ship field-level encryption with the honest statement. |
| D3 | Issue #6 items 6–8 (CLARIFY, TEACH-ME, MEMORIES) before 26 Dec? | No. They are new behaviour; schedule for January. |
| D4 | The four privacy exceptions (DASH's Claude calls, Hands screenshots, email classifier first line, chat-mic audio): fix, default off, or state? | Sort student-looking mail by rules only (small change, already proposed); state the other three as opt-in cloud features. |
| D5 | Google OAuth app: publish to production or reconnect before the event? | Reconnect on 25 Dec and show email on stage only if it passed both rehearsals; publishing can trigger a Google review, so not now. |
| D6 | Buy a code-signing certificate for the installer? | No for 26 Dec (cost, lead time); document the SmartScreen step; revisit with the first paying pilot. |
| D7 | Add a FastRoute key for the DASH reflex layer? | No. Stay on rules: that path is what the 21,792-sentence corpus tests, and it adds no cloud dependency. |
| D8 | Run the KB clean-up (975 → 289 records, copy run clean) on the real DB? | Yes, after a backup, before the first pilot session. |
| D9 | Version label of the build of record (`package.json` says 1.0.0; ROADMAP once said "v0.9 installer")? | 1.0.0 for the Congress build, with release notes; RC builds carry a suffix in the file name only. |
| D10 | Public default branch `main` is a 16 Nov snapshot, 203 commits behind. Update it? | Yes: fast-forward `main` to the build-of-record tag on 22 Dec so judges see the real code and README. |
| D11 | Pilot target: how many teachers, and may their question papers join the private label set? | 3 teachers; papers only with written permission, into `eval/data/private/`. |
| D12 | Features built during the freeze on 11 Dec (ROUTINE-1, TIME-FMT, SET-UI, EM7, KB-PDF): keep in the Congress build? | Keep each one that passes its live check by 16 Dec; hide the ones that do not. |
| D13 | Weak-CLO explanation: stay local-only or send course aggregates to Claude when Claude is the provider (open since 2026-12-07)? | Stay local-only: it is the claim the pitch makes and it is the measured path. |
| D14 | Remove tracked debug files from the repo root? | Yes, after a read-through for personal data; they are not working code. |
| D15 | Which Congress deliverables and formats are required (poster size, slot length, submission form)? | Ask the organisers by 15 Dec; not recorded anywhere in the repo. |

---

## 7. Cut list

Drop in this order when a day's end-of-day check is missed twice. Each cut is written into `docs/KNOWN-LIMITATIONS.md` and removed from the deck the same day.

1. Optional SQLCipher spike (WS-D).
2. Hands (screen-driving) commands on stage; keep rule/reflex voice commands.
3. Email on stage (filters, reply, send) and anything needing a Gmail reconnect.
4. Dark-mode fixes beyond the documented dropdown; present in light theme.
5. The 11 Dec features that have not passed live (ROUTINE-1, TIME-FMT, KB-PDF, EM7): hide them.
6. BUG-SY2 and Syllabus Doctor on stage; mention it as part of the product, do not demo it.
7. S10 dependency upgrades beyond those with a drop-in fix; list the rest.
8. Soak test length (2 h → 45 min) and the second day of Hands trials.
9. Poster polish and the second video take.
10. All DASH voice on stage: hero flow by clicks plus the recorded voice video.
11. Session B on teachers' own laptops → Session A only.
12. Further Bloom's rule work → E5-fallback with the baseline figure.

**Never cut:**
- Hero flow offline on the competition laptop from the installed build, < 60 s warm (E1), with both dress rehearsals (E19).
- Student data local-only: PII tests green, no student identifier in any cloud request, nothing real in git, issues or slides (E14).
- ShadSync maths and marks import at 100% and the explanation fact-check at 100% (E3, E8).
- `npm test` green on the build of record (E10) and the clean-machine install (E13).
- Honest numbers: no "90%", no "all data encrypted", no "used by teachers" unless measured (NFR-20).
- At least one real teacher session, or the plain statement that there has been none (E16).
- The backup video (E20).
- Working Rules 2 and 3 (copy first, Shad's OK; no keys or student data committed).

---

## 8. After 26 Dec

- **First paying pilot (January–February 2027):** one DIU department through one accreditation cycle; signed installer; pricing from measured time saved; support channel; the commercial tiers of BRD §11 tested, not assumed.
- **Security:** whole-file database encryption (BUG-002 / ADR-002) on a copy first, then the real DB with Shad's OK; close the DASH cloud-call exceptions behind the same PII guard.
- **Accuracy:** LoRA fine-tune of qwen2.5:3b on the command set and the teacher-labelled questions (rented GPU); independent test set from the department papers; CLO/PLO check once course outlines are provided.
- **DASH behaviour:** issue #6 items 6–8 (clarify with choices, "teach me"/to-do, one "what DASH remembers" screen).
- **Real portal integration:** replace the DIU Teachers Portal stand-in behind its interface (CLAUDE.md module 12); needs DIU's agreement and an API or export format: not recorded.
- **macOS:** `electron-builder.yml` has a dmg target and a notarize hook; never built or tested. After Windows is stable with paying users.
- **Other accreditation bodies and universities:** framework adapters (BRD §10, 12-month vision).

---

## Appendix: where the repo's documents contradict each other

Recorded so that nobody plans from the wrong line. The newer record or the code wins; none of these files is edited by this plan.

| # | One place says | Another place says | Used in this plan |
|---|---|---|---|
| C1 | Issue #5 body: the 4 failures without the converter are "S2 cloud-path cases that need Ollama" | Issue #5 later comment: the cause was BL12 (plain-text uploads needing `converter.exe`), fixed on `fable/todo-bugs`, 0 fail on the office PC | The comment (later, with the fix). Issue #7 still shows the 4 failures because that branch predates the merge. |
| C2 | ROADMAP 2026-12-09: "main fa8c1bb" | `git`: `main` is e8cf638 (2026-11-16); fa8c1bb is on `audit/tests-and-benchmarks` | Integration branch = `audit/tests-and-benchmarks`. |
| C3 | ROADMAP 2026-12-08 (W6): "signed installer only" | `electron-builder.yml`: signing lines commented out; FRD NFR-18: "The installer is not code-signed" | Unsigned (D6). |
| C4 | CLAUDE.md hero target and DEMO-SCRIPT: fully offline on qwen2.5:3b | 11 Dec rehearsal and stage rules: provider "Claude (my login)" with Wi-Fi off; which engine produced each timing is not recorded | Decision D1. |
| C5 | ROADMAP 2026-12-07: "MVP show on Dec 13", "Code freeze Dec 12" | Issues and ROADMAP 2026-12-11: demo on Dec 12; ROADMAP "After the sprint": "Code freeze: Dec 19" | Demo 12 Dec; code freeze for the Congress 19 Dec. |
| C6 | STATUS header: "no `src/` file has been modified; nothing is fixed yet"; §3 and §11 still list B2, B3, B4, SH1, SH2, X1, RM1, V2 without a fixed mark in the tables | STATUS headline notes and ROADMAP Day 3: fixed 2026-11-11 | Fixed (FRD 10.3 #10 flags the same drift). |
| C7 | BUGLOG LIMIT-004: "Full email sending not implemented" | EMAIL-REPLY (af8eaa7) and EM7: send with approval exists | Sending exists; unverified live for new emails. |
| C8 | CLAUDE.md tech stack: "Voice: OpenAI Whisper API"; Core Modules: "SQLite + SQLCipher" | DASH voice uses local Parakeet / whisper.cpp; the chat mic uses cloud Whisper; SQLCipher is blocked (BUG-002) | Code and FRD 10.3 #7. |
| C9 | STATUS 2026-11-21: hybrid Bloom's 95.1% on the synthetic test (gemma4:e2b) | `eval/REPORT.md` (2026-11-27, qwen2.5:3b): hybrid 85.4%, nothing routed to the model; real questions 67.7% | 85.4% synthetic and 67.7% real; 95.1% is not quoted. |
| C10 | QUALITY.md: components are done when measured by `npm run eval` | `eval/REPORT.md`: CLO mapping, Syllabus Doctor gaps and explanations are "not yet measured" there; explanations are measured by a separate tool | WS-C adds the explanation check to the eval run; the other two are stated as not measured. |
| C11 | `.claude/TRANSFER.md`: enter three cloud API keys on first launch; installer 80–150 MB | Local-first direction; STATUS: installer 176 MB in May, `app.asar` 252 MB | TRANSFER.md is rewritten after the 15 Dec install (WS-E). |
| C12 | Test totals: 974 + 234 (DEMO-SCRIPT at 6b59566); 970 + 215 (FRD); 984 (issue #5); 1,035 + 242 (issue #7) | Different commits and PCs | Re-count on the build of record; quote only that. |
| C13 | CLAUDE.md "What Claude Code Must Do" refers to BUGLOG.md and DECISIONS.md | Both live under `.claude/`; there is no root `DECISIONS.md` | `.claude/BUGLOG.md`, `.claude/DECISIONS.md`. |
