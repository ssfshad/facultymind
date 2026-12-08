# Merge state + rules for agents (2026-12-07 night, resumed). Read AGENT-BRIEF.md and MERGE-BRIEF.md (same folder) first; THIS file overrides them where they differ.

## Already done (do not redo)
- Step 3 shared Claude pool: committed 49b53f1 (src/modules/ai/claude-pool.js; model-router sendClaudeLogin uses getPool();
  DASH's src/dash2/src/claude-pool.js must re-export it). Host calls closePool() once at quit.
- npm install sherpa-onnx-node@^1.13.8 sql.js@^1.14.1 done (package.json/lock changed, uncommitted, owned by W1).
  Verified under Electron 32.3.3 (ELECTRON_RUN_AS_NODE): sherpa-onnx-node loads, sql.js works, onnxruntime-node 1.26 runs
  DASH's recall/embed.js with D:\Projects\dash\resources\embed-models (384-dim, sane similarities). Keep 1.26.
- src/dash2/ is a raw copy. Dead-code pruning NOT started (feedback.js, contact.js, hosted/, account*, etc. still there).
- src/main/dash2-view.js (webview host, 107 lines) exists, unwired.

## Test baseline
523 tests, 511 pass, 10 todo, 1 skipped, 1 FAIL = BUG-S2 (tests/unit/security.test.js:84) caused by untracked src/dash2:
hits in src/dash2/companion/src/ask-error.js, llm.js, stt.js, src/dash2/src/ai.js.
Rule: after pruning, re-run the scan; add a NAMED per-file exemption for each remaining DASH file (like whisperflow.js),
with a comment "DASH 2.0 own cloud calls: privacy is Shad's decision (2026-12-07), not gated by pii-guard". Never exempt all
of src/dash2/, never touch the sendCloud half of the test.

## Dependency mismatches DASH vs FacultyMind (W1 must check every use in src/dash2)
pdf-parse DASH ^1.1.1 vs FM ^2.4.5 (different API!) · openai DASH ^7.5 vs FM ^4.99 · @anthropic-ai/sdk DASH ^0.120 vs FM ^0.39 ·
@google/genai DASH ^2.18 vs FM none. Keep FM versions unless a DASH call really needs the newer API; adapt DASH code or
add the dep; FM's own code must keep working (npm test).

## GOAL (Shad, 2026-12-07 night) — overrides wording elsewhere
DASH 2.0 is NOT a separate app inside FacultyMind: it IS FacultyMind's assistant "DASH". One app, one window,
one tray icon (FacultyMind's), one name. Nowhere visible to a user may say "DASH 2.0", "companion", the upstream
project, "merged" or another app name: window titles, tray tooltip/menu, notifications, settings labels, About,
installer, logs shown in UI. Feature list = FacultyMind features (voice control, screen help/Guide, Hands, offline
speech...). DASH must be able to RUN THE WHOLE OF FACULTYMIND by voice/text: open any screen, run the hero flow
(Bloom's, ShadSync import/attainment, BAETE PDF), vault, schedule, reminders, email — step 5 is core, not optional.
Internal code paths/names (src/dash2, dash2-host) are fine. LICENSE: "Copyright (c) 2026 Shad" ONLY. Shad 2026-12-08: NO other author names anywhere (files, UI, docs)
without his permission. Third-party LIBRARY credits (Electron, onnxruntime, sherpa-onnx, Parakeet model) are fine in NOTICE.

## Shad's decisions (2026-12-07 night)
- Closing the FacultyMind window QUITS EVERYTHING (DASH included). One run-once shutdown in before-quit (closePool, vault temp
  cleanup, DASH shutdown). Tray icon may stay while the window is open, but no "keep running in tray".
- Brain animation keeps pausing when the window loses focus.
- Exam guard: NOTHING happens when a lockdown/exam browser is detected. FacultyMind and DASH stay normal
  (do not start examGuard; no standDown).
- Quit cleanup capped at 30 s total; vault temp-file deletion runs first, always.
- Knot overlay (2026-12-08): ALWAYS visible on the desktop (as DASH today), and it closes when FacultyMind closes. Idle CPU may be cut (static frame when idle) without hiding it.
- Token rule: read the app as TEXT over CDP (innerText / Accessibility.getFullAXTree); screenshots only for
  visual checks (theme, animation, layout).
- Privacy/student-data gating of DASH screen/voice: Shad's call later. Do not add blocks; do not weaken FM's pii-guard.

## Agents (same working tree, commit ONLY your own paths, "DASH2-<n>:" messages, npm test 0 new fails before commit)
- W1 merge-core: OWNS src/main/main.js, package.json, package-lock.json, electron-builder.yml, .gitignore, src/dash2/** (except
  companion/home/**), src/main/dash2-host.js, scripts/fetch-dash2-resources.js, LICENSE/NOTICE/THIRD_PARTY_NOTICES,
  tests/unit/security.test.js (BUG-S2 exemptions only), new tests/unit/dash2-*.test.js except dash2-view tests.
- W2 dash2-ui: OWNS src/main/dash2-view.js, src/main/preload.js, src/renderer/** (DASH tab sub-tabs), src/dash2/companion/home/**,
  tests/unit/dash2-view*.test.js. Needs main.js lines? Write them in your final report as an exact patch; W1/lead applies them.
- W3 live-test: OWNS src/modules/ai/entity-fixups.js, src/modules/ai/intent-rules.js, tests/unit/dash-commands.test.js,
  tests/unit/entity*.test.js. If a fix needs main.js, report the exact patch instead of editing.
- 2026-12-08 round 2: W4 voice-control (step 5) OWNS src/main/main.js once W1 has committed DASH-UI6 (W1 then no
  more main.js edits), src/main/dash2-app-router.js (new), src/main/dash2-host.js (router wiring only),
  src/modules/ai/module-router.js, tests/unit/dash2-app-router*.test.js. W3 OWNS src/modules/ai/dash-commands.js
  + live testing. W1: DASH-UI6, then build/smoke only.
- Shad's running app uses his REAL profile: never drive it over CDP, never kill electron by image name (PID only).
  Every launch: scratch --user-data-dir under YOUR scratchpad + your own --remote-debugging-port.

## Shad's decisions, 2026-12-08 (after Opus QA)
- Vision offer: native "DASH" dialog (Download / No, thanks). Ollama started by DASH is stopped at quit (by PID); an already-running Ollama is left alone.
- Screenshots: do NOT hide FacultyMind's window from DASH screen captures (no setContentProtection).
- Global shortcuts: keep as is (Ctrl+Shift+T, Ctrl+Shift+Space, Esc, Ctrl+Win, Ctrl+Alt).
- Parakeet: keep the automatic download (45 s after launch). Pre-install it on the demo laptop anyway.
- OpenWhispr echo filter (MIT) credit kept in prompt-echo.js and listed in THIRD_PARTY_NOTICES (project credit, approved).
