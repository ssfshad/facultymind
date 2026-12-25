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

## After 1.0.0-rc1 (branch `fable/dec25`; NOT in the congress build)

Everything above describes the RC1 build and stays true for it. The work below is on `fable/dec25` only. Each row names its tests; none of it has been seen in a live session yet.

| Exception above | What changes | Evidence |
|---|---|---|
| 1. DASH cloud calls not redacted | Every DASH call that leaves the PC (Claude through the login or a key, Gemini, the other own-key providers) passes the same PII guard as FacultyMind's own AI path. Known names, name parts, IDs, enrolment numbers and DIU-shaped IDs leave as placeholders and are put back on the laptop, streamed replies included. If the student list cannot be read, nothing is sent. The local model is not redacted: nothing leaves the PC. | `tests/unit/dash2-shield.test.js` (15), `src/dash2/test/llm-shield.test.js` (7) |
| 2. Hands screenshots not redacted | A DASH screenshot is held back from every cloud model when the text that travels with it (the ask, the window title, the controls Windows lists) shows a student record: (1) a student ID or enrolment number, stored or DIU-shaped; (2) a student's name, whole as stored or two of its parts side by side; (3) a roster or marks table; (4) any part of a student's name on a screen that also says marks, attendance, CGPA, class test and the like, or three students' name parts on a screen that says student, roster, class list, section or batch. Then only a local vision model sees it, or the step is taken without a picture and the person is told why. A task that never touches the screen takes no screenshot at all. `studentShield: 'strict'` in DASH's settings holds a screen for any single part of any student's name; that was the first rule, and on a PC with a class list of common names it held back most browser windows (seen in a live run: a pizza search). **Which of the two is the default is the owner's call; this branch ships rules (1) to (4), with strict one setting away.** | same; `tests/unit/dash2-tools-host.test.js`; `src/dash2/test/agent-blind.test.js` |
| 3. Email text and the chat | Email content never reaches a cloud model as chat history: a turn that showed, summarised or replied to an email is kept out of what the cloud model is sent next. The classifier that sorts mail runs on the local model or on rules. | `tests/integration/email-history-privacy.test.js` |
| new: files and pictures in the chat | A chat attachment that is a spreadsheet, a student table, or holds a student ID, a known student or a roll number is read by the local model only, or refused. A picture goes to a cloud model only after a yes for that picture. | `tests/integration/pii-leak.test.js` (PRIV-ATTACH, PRIV-IMAGE sections) |
| new: what a cloud prompt carries | No grade statistics. Email addresses, phone numbers and roll numbers leave as placeholders, like names and IDs. | `tests/unit/pii-guard.test.js`, `tests/integration/pii-leak.test.js` |
| new: Syllabus Doctor | A course profile goes to OpenRouter only when OpenRouter is the chosen provider (a stored key used to be enough). The same now holds for the Bloom's question-paper pass and the lesson-plan reader. | `tests/integration/pii-leak.test.js`, `tests/unit/syllabus-doctor.test.js` |
| **changed: Bloom's classification** | In RC1 a question's Bloom's level came from rules or the local model only. On this branch, when a cloud model is the chosen provider (Claude by default) and the PC is online, the **text of the questions the rules are unsure of** is sent to that provider in one request, through the same privacy guard as every other cloud call (a student name or ID in a question leaves as a placeholder). A question paper is not student data; marks, names and attainment are never part of this request. Offline, with the local model chosen, or with the pass switched off (`FM_BLOOMS_CLOUD_PASS=0`, or the setting `blooms_cloud_pass` = 0), nothing is sent, as in RC1. The weak-CLO explanation is unchanged: local model only. | `tests/unit/ai-route-pass.test.js`, `tests/integration/pii-leak.test.js` |
| new: typed chat offline | With no internet a typed ask is answered by the local model when it is running, otherwise refused with one sentence; no cloud call is attempted. | `tests/unit/offline-chat.test.js` |
| new: the crash log | Fixed text, channel names and error classes only; error messages, page console text and message payloads are never written, and each line is scrubbed of ID, email, key and quoted-text shapes. | `tests/unit/app-log.test.js` |
| new: DASH reads files | `read_file` never hands a model the text of a roster, a marks sheet or a file that names three or more students, and refuses when that cannot be checked. A file that only mentions a student is read, and the name leaves as a placeholder. | `tests/unit/dash2-tools-host.test.js` (11), `src/dash2/test/docs.test.js` |
| new: DASH asks the web | A question that names a student is not sent. Once a task has read a file, the clipboard or a command's output, anything that would send words to the web is shown on a card first. | `tests/unit/dash2-tools-host.test.js`, `src/dash2/test/agent-blind.test.js` |

**Still not guaranteed after this work:**
- A student who is not in the database and is named in free text, with no ID beside the name.
- Student data that exists only as pixels in a screenshot (a scanned marks sheet, an app that reports no text to Windows).
- A marks sheet in a PDF whose columns come out as running text with no IDs.
- A screenshot that shows a student's first name or surname on its own (no ID, no second part of the name beside it) on a screen with no word about marks, attendance or a class is not held back. The words sent with it still carry a placeholder for that name; the pixels do not. A student stored under a single name counts as one such part. The strict setting closes this at the cost above.
- The demo students seeded in every install count as students: their names are held and replaced like real ones.
- Reply drafts for ordinary mail use the cloud model (the owner's decision of 9 Dec). A student who writes from a private address with no recognised ID counts as ordinary mail, so that name goes; so do the words the teacher types for the reply.
- A chat file that names students who are not in the database and has no table header, no IDs and no roll numbers.
- A picture, once the teacher has said yes to it: it is not redacted.
- Counts and labels that are not identifiers: the number of students, classes per week, course names.
- Landline numbers with no "phone" word beside them, short roll numbers, postal addresses.
- Exceptions 4 to 9 above are unchanged (`docs/PRODUCTION-PLAN.md`).
