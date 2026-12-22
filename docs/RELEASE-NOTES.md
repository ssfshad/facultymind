# FacultyMind — Release Notes

## 1.0.0-rc1 (2026-12-22)

Built from tag `v1.0.0-rc1` = commit `f76bb4a` on `audit/tests-and-benchmarks`
(`npm run build:win`, Electron 32.3.3, electron-builder, NSIS, x64).

| Item | Value |
|---|---|
| File | `build/FacultyMind-Setup-1.0.0.exe` |
| Size | 361,746,254 bytes (about 345 MB) |
| SHA-256 | `c1f4329da6fa66855b45980d5dddc490d471a2149e51005c42d40af320ec7059` |
| Signing | None (no certificate configured). SmartScreen: "More info → Run anyway". |
| Converter | `converter.exe` (685 MB) is not bundled; Word is read in-process, PDFs by text layer, text files directly, photos by OCR. |

### Tests at this commit (Windows, this dev PC)
- `npm test`: 1094 tests, 1093 pass, 0 fail, 1 skipped, 0 todo.
- `src/dash2/test`: 247 tests, 247 pass.

### Contents
Merges of `fable/todo-bugs` (10 todo bugs fixed), `fable/demo-files` and
`fable/dec11-bugs` (email filters/send, routine import, reminders, dictation,
vault drop and text search, dark-mode dropdown). See STATUS.md and BUGLOG.md.

### NOT yet verified on the installed build
- Clean-machine install (second PC or fresh Windows user): install, first launch with network off, PIN, demo course, hero flow with the Desktop demo files, BAETE PDF.
- DASH smoke list: push-to-talk, dictation (Ctrl+Win), "open the browser", "copy the link". The installed build is needed for the `resources/win/hands.ps1` changes (DICTATION-DUP, DASH-FRONT).
- Live checks of issue #7 (items 1–21), #5 and #3.
- Ollama + `qwen2.5:3b-instruct` on the competition laptop; offline voice assets pre-downloaded.
- Uninstall behaviour for `%APPDATA%` data (not recorded).

### Known open
- Offline DASH: plain questions go to Claude (45 s timeout, no qwen fallback); voice "show weak CLOs" mis-heard.
- Privacy claim: DASH's Claude calls skip PII redaction, so "student data never leaves the laptop" holds for FacultyMind's own AI path only. Wording or code decision pending.
- Competition laptop model, RAM and Windows build are not recorded here yet.

### Build note
The working tree at build time also held untracked, uncommitted files (`UI Suggestion/`, capstone and guide documents under `docs/`). None are part of the app source.
