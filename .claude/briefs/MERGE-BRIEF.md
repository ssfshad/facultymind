# DASH 2.0 -> FacultyMind merge brief (2026-12-07). Deadline Dec 11. Read AGENT-BRIEF.md (same folder) for hard rules too.

Shad's decision: merge the FULL DASH 2.0 (D:\Projects\dash: voice hold-to-talk, offline STT, TTS, knot overlay, screen reading,
Guide, Hands controlling PC + browser) into FacultyMind (D:\Projects\facultymind), working as it does today. Inside FacultyMind it
is still just "DASH" (one assistant with the existing chat DASH). Student-data/privacy gating: NOT our job now (Shad decides later)
-- do not add blocks for it, but don't weaken FacultyMind's existing pii-guard on its own cloud calls either.

Study findings (read-only agent):
- Stay on FacultyMind's Electron 32.3.3 (DASH asks ^43 but no 33+ API found). sherpa-onnx-node + onnxruntime-node are N-API.
  FacultyMind has onnxruntime-node 1.26 (DASH pins 1.29, used only by companion/src/recall/embed.js) -> keep 1.26, test embed.
  sql.js (WASM) stays as separate dash.db for now.
- Copy dash/src and dash/companion to facultymind/src/dash2/ unchanged (relative requires). Skip node_modules, dist, build,
  dash-install-test, phone-control (LAN server: security liability, DROP).
- companion/index.js exports initCompanion(hooks) only; host-driven seam (see dash/src/main-companion.js:711).
  Write src/main/dash2-host.js (~250 lines) from main-companion.js: db open, secrets.init, sttLocal.init, examGuard, initCompanion
  ({standalone:true, desktopComplete, desktopWarm, showDesktop->FacultyMind mainWindow, onVoiceState, ...}).
  userData: FacultyMind userData + 'dash2/' (main-companion.js:26 forces %APPDATA%\DASH -- do not).
  Add app.requestSingleInstanceLock() to FacultyMind main.js (it has none). Tray comes from DASH.
- Resources: dash/resources (whisper 16 MB, whisper-models 57 MB, embed-models 23 MB, win/*.ps1). DO NOT commit large binaries
  to git: gitignore them and add a script (scripts/fetch-dash2-resources.js) that copies them from D:\Projects\dash\resources
  (or documents where they come from); commit only the small .ps1 files. Add to electron-builder.yml: extraResources resources/,
  asarUnpack onnxruntime-node, sherpa-onnx-node, sherpa-onnx-win-x64. Parakeet model (~490 MB) downloads on first run.
- Dead code to drop: companion/src/hosted/, account*.js, entitlement, feedback, stats intro, contact, channel, updates,
  settings-sync, src/license.js, lag/, Feedback/Account UI rows.
- LICENSE: FacultyMind is Shad's. src/dash2/LICENSE (or THIRD_PARTY_NOTICES) with
  "Copyright (c) 2026 Shad" ONLY (Shad 2026-12-08: no other author info anywhere), full MIT text, plus NOTICE and the
  Parakeet CC-BY-4.0 credit; make sure electron-builder packs it.
- Claude: FacultyMind src/modules/ai/model-router.js sendClaudeLogin (:324) spawns `claude -p` cold, text only.
  DASH src/claude-pool.js has warm spares, streaming, images. Make ONE shared pool (src/modules/ai/claude-pool.js singleton)
  used by both; FacultyMind calls stay behind sendCloud's piiGuard.
- Voice -> FacultyMind commands: later step (handleAiSend extracted from main.js ai:send; routeUtterance index.js:4834).

Workers commit only their own files with explicit paths (other agents share the tree). npm test 0 fail before commit.
Commit messages "DASH2-<n>: ...". Run the app only with a scratch --user-data-dir under the scratchpad and the port you were given.
