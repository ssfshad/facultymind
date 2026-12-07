# Brief for FacultyMind agents (2026-12-07)

Repo: D:\Projects\facultymind (Electron desktop app, Windows). Branch audit/tests-and-benchmarks. Read .claude/CLAUDE.md first.
Owner: Shad. MVP demo Dec 13, code freeze Dec 12. Priorities: every button works, fast, works on "Claude (my login)" provider.

## What DASH is
The chat assistant: main chat src/renderer/js/chat.js + floating chat src/renderer/js/floating-chat.js, both share
window.chatSync (chat.js top) and window.sharedHistory. Main process: ipcMain 'ai:send' in src/main/main.js routes
message -> classifyIntent (src/modules/ai/model-router.js; rules in intent-rules.js; instant entities in entity-fixups.js
quickEntities) -> src/modules/ai/module-router.js handlers -> src/modules/ai/dash-commands.js (vault/reminder/class/lesson).
Replies: { text, data: { action?, buttons: [{label, action}] } }. Buttons render via chatSync.appendAiMsg(text, buttons) as
<button data-action="dash" data-arg="ACTION">, run by src/renderer/js/dash-actions.js (DashActions.run / showResult / ask).
Actions: nav:<view>, ask:<text>, vault:open|file|link:<id>, schedule:delete:<id>, reminder:done|snooze:<id>,
email:summary|full|open:<msgId>, email:att:<msgId>:<index>:open|vault.
Proactive pushes: main sends 'ai:proactive' {text, buttons}; both chats render with the same dash buttons.

## Done today (commits b0a7dae, 3cfdfdc)
- DASH-1: clear commands are routed mid-conversation (main.js ai:send).
- DASH-2: vault files (src/modules/vault/vault-files.js: AES-GCM bytes in <dbdir>/vault-files/*.bin, row type 'file',
  content_enc = encrypted JSON meta). IPC vault:save-file, vault:open-file, vault:file-info, vault:changed push; helpers in
  main.js: vaultDir(), deliverFile(), vaultKeep(), getEmailCached(); IPC email:attachment-at. Preload: api.vault.saveFile/
  openFile/fileInfo/onChanged, api.email.attachmentAt/summarize (summarize IPC NOT written yet), api.reminders.done/snooze.
- DASH-3: add class / delete class (confirm button) / lesson log by chat.
- DASH-4: reminders fire (src/modules/schedule/reminders.js, startReminderLoop in main.js, 20 s, Notification + ai:proactive).
- Tests: tests/unit/dash-commands.test.js. `npm test` = 434 tests, 0 fail, 12 todo (runs under Electron's Node; harness
  tests/helpers/harness.js: h.freshDb(), h.bootMain(), h.invoke(), h.src(), h.fakeAiRouter()).

## Hard rules
- Real student data (names/IDs) never goes to any cloud AI; every cloud call goes through model-router + pii-guard.
- Never touch %APPDATA% FacultyMind data. Never commit .env, keys, DB files, docs/ capstone files, "UI Suggestion/".
- Never use the Fable model. No new features outside the brief. Don't refactor main.js beyond what is needed.
- Files are CRLF; Bash heredocs strip backslashes: write scripts/patches with the Write/Edit tools.
- Other agents work in the same tree at the same time: commit ONLY your own files with explicit paths
  (git add <path> ...; never `git add -A`/`git commit -a`). End commit messages with:
  Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
- Run full `npm test` before committing; 0 fail.
- Never put Shad's real inbox content in logs, docs, commits or reports.
