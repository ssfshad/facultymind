# FacultyMind — Security and Privacy Statement (1.0.0-rc1)

Checked 2026-12-22 against commit `43f2a8c` (tag `v1.0.0-rc1` = `f76bb4a`). Each claim names the test or file that backs it.
Where a claim has an exception, the exception is stated next to it.

## What holds

| Claim | Evidence |
|---|---|
| Student data (marks, attainment, names, IDs) is analysed on the laptop. The weak-CLO explanation and Bloom's classification run on the local model (Ollama, `qwen2.5:3b-instruct`) or on rules. | `src/modules/ai/model-router.js`; `eval/REPORT.md`; hero flow runs with Wi-Fi off |
| Student identifiers are anonymised before any cloud AI call from FacultyMind's own AI path, and re-attached locally. | `tests/unit/pii-guard.test.js`, `tests/integration/pii-leak.test.js` (27 tests pass, run 2026-12-22) |
| Student name, student ID and enrolment number are encrypted per field (AES-256-GCM, HKDF subkeys; per-install key in Windows Credential Manager). Vault items and the optional email memory are encrypted the same way. | `.claude/SECURITY.md` §1; encryption tests in `npm test` |
| API keys and the Gmail token live in the OS keychain (keytar), not in the database or files. | `.claude/SECURITY.md` §3, §5 |
| PIN: PBKDF2-SHA256, 310,000 iterations, random salt; 30 s lockout after 3 wrong tries; 15 min idle lock. | `src/modules/security/auth.js`; auth tests |
| Renderer is isolated: `contextIsolation` on, `nodeIntegration` off, `webSecurity` on. | `src/main/main.js:178-179, 330-332`; `src/main/dash2-view.js:50-54` |
| DevTools is off in the installed app (`devTools: !app.isPackaged`; opened only with `--dev` when unpackaged). | `src/main/main.js:182, 290-292, 334` |
| No plain `http://` endpoints except localhost (Ollama, local OAuth callback). | grep of `src/` on 2026-12-22 |
| No API key or secret is tracked in git. The root `.env` exists locally and is git-ignored (`.gitignore:1`). | `git grep` for key patterns (only fake test strings found); `git ls-files` |
| Gmail scopes: `gmail.readonly` + `gmail.send`. A reply is sent only after the teacher confirms a pending draft. Email memory is OFF until the teacher turns it on. | `.claude/SECURITY.md` §5 |
| No usage statistics are sent. | DASH's settings file declares `sendStats: true` (`src/dash2/companion/src/store.js:73`) and its comments mention `stats.js` / `channel.js`, but neither file exists in this build and nothing reads the flag (grep, 2026-12-22). The flag is a leftover and should be set to `false` after Dec 26. Network scan of the installed build not done. |

## Exceptions — stated, not hidden

1. **DASH (voice/typed assistant) cloud calls are not passed through the PII guard.** "Student data never leaves the laptop" is true for FacultyMind's own AI path; it is not guaranteed for DASH when the active provider is Claude and student data is on screen or in the question.
2. **DASH Hands** (screen actions) can send a screenshot or page text to Claude without redaction.
3. **Email classification** sends the sender and the first line of a message to the chosen provider. Student-looking mail is sorted by rules and drafted by the local model only when a student ID/name or an `@s.diu.edu.bd` address is detected.
4. **Chat microphone** audio goes to the cloud transcription service (OpenAI Whisper) when that is configured. DASH voice uses local models.
5. **Marks are stored unencrypted** in the SQLite file. Only identifiers, vault and email memory are field-encrypted. Whole-file SQLCipher is blocked on Windows (BUG-002, ADR-002: after Dec 26). Without identifiers, marks cannot be tied to a student, but the file is not encrypted at rest.
6. **Email memory keeps sender/recipient addresses readable** (Shad's decision, Dec 9), and these may contain student IDs. The feature is OFF by default.
7. **Unsigned installer.** No code-signing certificate; Windows SmartScreen shows "More info → Run anyway".
8. **Dependency audit** (`npm audit --omit=dev`, 2026-12-22): 14 findings (10 high, 4 moderate) in `@xenova/transformers` (sharp/onnx/protobufjs), `mammoth`, `axios`, `onnxruntime-node` and their transitive packages. Not fixed before Dec 26: the suggested fix is a breaking downgrade of `@xenova/transformers`. These libraries process local files and run locally; none is a network listener. Not individually triaged.
9. **Open Gmail OAuth risk (BUG-EM5):** if the Google app is in Testing mode, refresh tokens expire after 7 days. Reconnect before the event.

## Not verified on the installed build

Clean-machine install; Ctrl+Shift+I check on the installed app; live pilot-session log review for cloud requests; SECURITY.md §8 checklist. See `docs/RELEASE-NOTES.md`.
