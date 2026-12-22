# FacultyMind - Functional Requirements Document (FRD)

## 1. Document control

| Field | Value |
|---|---|
| Document | Functional Requirements Document (FRD) |
| Product | FacultyMind (Windows desktop app, Electron), with ShadSync OBE engine and DASH assistant |
| Version | 1.0 |
| Date | 2026-12-09 |
| Owner | Shad (solo developer, Daffodil International University) |
| Status | Draft for the Dec 12 presentation |
| Companion document | [Business Requirements Document](./BRD.md) |
| Source of facts | The repository at the date above: code under `src/`, tests under `tests/` and `src/dash2/test/`, and the repo docs (ROADMAP.md, STATUS.md, QUALITY.md, BENCHMARKS.md, `.claude/*.md`, `docs/DEMO-SCRIPT.md`). Where a doc and the code disagree, the code wins and the disagreement is listed in section 10.3. |

### 1.1 Status legend (used in every requirement table)

| Status | Meaning |
|---|---|
| **Verified live** | Seen working in the running app (by Shad, or by Claude on a scratch/copied profile) and recorded in ROADMAP/STATUS. Not the same as "a teacher has used it": no teacher has used FacultyMind yet. |
| **Built, unit-tested, not yet verified live** | Code exists and automated tests pass (fake Gmail, temp folders, fake electron harness), but it has not been run against the real service or in a live session. |
| **Partial** | Works, but below its stated target or with a known open gap. |
| **Planned** | Not built, or built but switched off pending a decision. |

Test counts quoted in this document are the ones reported in ROADMAP.md (2026-12-09 evening): `npm test` 970 pass / 0 fail / 10 todo; `src/dash2/test` 215 pass / 0 fail. They were not re-run while writing this FRD.

## 2. Purpose, scope and references

### 2.1 Purpose

This FRD states what FacultyMind must do, in testable terms, and traces each function to the business requirements BR-01 to BR-10 in [BRD.md](./BRD.md). It is the basis for the acceptance plan in section 12 (Dec 12 demo and the faculty pilot).

### 2.2 Business requirements referenced

| ID | Business requirement (short) |
|---|---|
| BR-01 | OBE / BAETE accreditation work done in minutes |
| BR-02 | Student data privacy |
| BR-03 | Works offline on an 8 GB laptop |
| BR-04 | DASH hands-free assistant |
| BR-05 | Email workload reduction |
| BR-06 | Vault and files |
| BR-07 | Schedule and lesson tracking |
| BR-08 | Portal access |
| BR-09 | Enterprise-ready, responsible AI |
| BR-10 | Validation and commercialisation (pilot, metrics) |

### 2.3 Scope

In scope: the hero flow (question paper + marks sheet to a BAETE-ready PDF), the Bloom's Engine, Syllabus Doctor, ShadSync attainment, DASH (voice, dictation, Hands computer control, voice control of FacultyMind), Email, Vault, file operations, Schedule and reminders, Quick Portal and the DIU Teachers Portal stand-in, the AI gateway and privacy layer, security, settings and onboarding.

Out of scope: `emailbridge-main/` (not touched this sprint); a real DIU portal connector (the local screens are a demo stand-in); macOS packaging (secondary); a web or mobile version.

### 2.4 Product direction that shapes the requirements

- Pitch: "Accreditation work that takes days, done in minutes. The whole accreditation flow runs offline."
- Local-first AI. Cloud providers are optional and must never receive student identifiers.
- DASH is FacultyMind's built-in voice and screen assistant. It is not a separate product and is never presented as one.
- Email, Vault, Quick Portal and the DIU Teachers Portal are core features and always shown (Shad, 2026-12-07). The Settings "Labs" switch now only controls the background assistant (Cortex check-ins).

## 3. System overview

### 3.1 Architecture

```mermaid
flowchart TB
  subgraph UI["Renderer (sandboxed, CSP, no inline scripts)"]
    R1["Screens: Chat, Schedule, ShadSync, Bloom's, Email, Vault, Quick Portal, DIU Portal, Settings"]
    R2["DASH tabs and floating chat"]
    R3["Portal webviews (DIU, BLC)"]
  end
  subgraph MAIN["Electron main process (src/main/main.js)"]
    M1["IPC handlers (refused while locked)"]
    M2["Module router: intent rules, then model, then handlers"]
    M3["ShadSync engine and queries"]
    M4["Bloom's engine and document ingest"]
    M5["Email modules"]
    M6["Vault, Schedule, Reminders"]
    M7["Security: PIN, student-crypto, keytar"]
    M8["pii-guard (anonymise before cloud)"]
    M9["model-router.js (the only AI gateway)"]
    M10["DASH host and app router"]
  end
  subgraph DASH["DASH companion (src/dash2)"]
    D1["Voice: push-to-talk, local speech-to-text"]
    D2["Dictation (Ctrl+Win)"]
    D3["Hands skills and file skills"]
    D4["Sidecar hands.ps1 and probe.ps1 (keyboard, clipboard, windows)"]
  end
  DB[("SQLite file in userData (better-sqlite3)")]
  KEY[["Windows Credential Manager (keytar)"]]
  OLL["Ollama on localhost: qwen2.5:3b-instruct (default), gemma4:e2b (selectable), qwen3-vl:4b (vision, asked once)"]
  CLAUDE["Claude via signed-in claude CLI pool (optional)"]
  CLOUD["GPT-4o, Gemini, OpenRouter (optional, key in keytar)"]
  GM["Gmail API (OAuth)"]
  OS["Windows OS: notifications, clipboard, windows"]
  R1 -->|"IPC"| M1
  R2 --> M10
  M1 --> M2
  M2 --> M3
  M2 --> M4
  M2 --> M5
  M2 --> M6
  M3 --> DB
  M4 --> DB
  M5 --> DB
  M6 --> DB
  M7 --> KEY
  M2 --> M9
  M9 -->|"local, no redaction needed"| OLL
  M9 -->|"cloud path"| M8
  M8 -->|"redacted text only"| CLAUDE
  M8 -->|"redacted text only"| CLOUD
  M5 --> GM
  M10 --> DASH
  D1 --> D3
  D3 --> D4
  D4 --> OS
  DASH --> M10
  R3 -.->|"remote pages, no mic or clipboard"| UI
```

Key properties, confirmed in code:

- All AI calls from the app modules go through `src/modules/ai/model-router.js` (ADR-003). DASH's own calls (`src/dash2/src/ai.js`, `ask-error.js`, `llm.js`, `stt.js`) are a documented exception (see 3.3).
- The renderer talks to the main process only through the preload bridge (`window.api`); `contextIsolation` is on, `nodeIntegration` off, `sandbox` on.
- The database is one SQLite file in the user-data folder (`facultymind.db`, WAL mode).
- Ollama is reached on `localhost:11434` only.

### 3.2 Hero flow data flow

```mermaid
flowchart LR
  A["Question paper (PDF, Word, photo)"] --> B["Text extraction: MarkItDown converter.exe in dev, then pdf-parse / mammoth, then Windows OCR / tesseract.js"]
  B --> C["Split into questions"]
  C --> D["Bloom's level per question: rules, then local model for uncertain ones"]
  D --> E["Question to CLO suggestion"]
  F["Marks sheet (.xls/.xlsx)"] --> G["Preview: join sheet to paper, teacher confirms CLO per question"]
  E --> G
  G --> H["Import in one transaction, student identifiers encrypted"]
  H --> I["ShadSync: CLO, CO, PO attainment, gaps below 60 percent"]
  I --> J["Weak-CLO facts: numbers, weakest question, topic, Bloom's level"]
  J --> K["Local model explains WHY and WHAT to change"]
  K --> L["Fact check: every number must exist in the facts, else code-written fallback"]
  L --> M["BAETE PDF with explanation, footer: Powered by ShadSync OBE Engine within FacultyMind"]
```

Measured (ROADMAP 2026-11-27, scratch profile, local qwen2.5:3b): about 18 s machine time; on a copy of the real profile about 28-30 s. On the 8 GB test laptop with Chrome and Word open, 2026-12-06: flow 50.6 s (Bloom's 8.1 s, explanation 42.5 s) but 107.8 s including the model load, with paging; see NFR-01.

### 3.3 Privacy data flow

```mermaid
flowchart TB
  S[("Student records in SQLite: identifiers AES-256-GCM encrypted")]
  S --> Q{"Request carries student data?"}
  Q -->|"yes: marks, attendance, rosters, student email"| L["localOnly: Ollama only. If Ollama is down the call is refused, never sent to a cloud model"]
  Q -->|"no, or aggregates only"| R{"Which provider?"}
  R -->|"Ollama"| OL["Local model, nothing leaves the laptop"]
  R -->|"Claude login, Claude, GPT-4o, Gemini, OpenRouter"| PG["pii-guard: names, IDs, enrollment numbers, DIU-ID-shaped strings become placeholders"]
  PG -->|"fails closed if the student list cannot be read"| X["Call blocked"]
  PG --> CL["Cloud model sees placeholders only"]
  CL --> RE["Response returned; placeholders restored locally"]
  subgraph EXC["Documented exceptions (open items, section 10)"]
    E1["DASH's own Claude calls skip pii-guard"]
    E2["Hands sends screenshots and page text to Claude without redaction"]
    E3["Email classifier sends sender and first line of each mail to Claude"]
    E4["Voice audio to OpenAI Whisper (chat mic) cannot be redacted"]
  end
```

Where anonymisation happens: inside `model-router.js` (`sendCloud`), through `src/modules/security/pii-guard.js`, per call and per provider. Local Ollama calls are not redacted because nothing leaves the machine. The mapping from placeholder to real value lives only for that request.

## 4. User roles

| Role | Description | Main functions |
|---|---|---|
| Faculty user (teacher) | The only operational role. One teacher per installation, protected by a PIN. | All modules. |
| Department head / accreditation coordinator (consumer of output) | Receives the BAETE PDF and attainment tables. Does not use the app. | Reads FR-RPT outputs. |
| Developer / administrator (Shad) | Builds, packages, imports demo data, manages keys and models. | Settings, DB export/import, Labs toggle, model choice. |
| Remote services (not users) | Ollama, Gmail, optional cloud models. | See section 9. |

Students never log in. They appear only as data rows.

## 5. Functional requirements

Format: one table per module. Columns: ID, requirement (description, inputs, processing rules, outputs), acceptance criteria (testable), BR trace, status. "Teacher" means the faculty user.

### 5.1 ShadSync OBE engine (FR-OBE)

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-OBE-01 | **Attainment chain.** Input: marks and the course's assessment metadata (assessment columns, max marks, CLO/CO/PO maps). Processing: per student, score on the items mapped to a CLO divided by their max, times 100; CLO to CO and CO to PO by the mapped weights (`shadsync-engine.js`). A CO may also map straight to assessment columns (marks-sheet courses). Output: per-CLO, per-CO, per-PO average and a "below threshold" flag. | For the seeded demo course, the engine reproduces the reference values in `.claude/DUMMYDATA.md` to within 0.1 percentage points (QUALITY.md target 100%). A blank mark counts as not graded, not zero, for a student with no mark in a mapped column. An outcome mapped to no scored assessment returns "no data", not 0%. | BR-01 | Verified (unit tests against the reference; hero flow run in app on a scratch profile 2026-11-27) |
| FR-OBE-02 | **Threshold and gap rule.** Default threshold 60% (per-course setting `meta.threshold`). A CLO is flagged a gap when more than 40% of graded students are below the threshold. A CO or PO is flagged when its average is below the threshold. | A test course with 41% of students below 60% flags the CLO; 40% does not. The list of students below threshold is sorted lowest first. | BR-01 | Verified (unit tests) |
| FR-OBE-03 | **Marks-sheet import.** Input: `.xls` or `.xlsx` CIA sheet. Processing (`marks-importer.js`): detect columns, max marks, CO/PO/Bloom's rows and USN/ID headers; show a preview first; then import in one transaction with student identifiers encrypted (FR-SEC-05). A layout that conflicts with the course's existing layout is refused with a message. Output: rows in `assessment_columns` and `assessment_marks`. | Import is cell-exact on the eval set (858 cells, 100%, QUALITY.md). A failed import leaves the previous data intact. Import of the demo sheet completes in under 1 s (measured 0.25 s). | BR-01, BR-02 | Verified (eval + in-app run) |
| FR-OBE-04 | **Paper join.** The marks sheet is joined to the analysed question paper: max marks and Bloom's level come from the paper; the engine suggests a CLO per question (`paper-join.js`); the teacher confirms or changes it before import. A blank course code is taken from the file name. | After confirmation, every question column in the sheet carries a CLO and a Bloom's level. Changing a CLO in the preview changes the stored mapping. | BR-01 | Verified (in-app, demo files) |
| FR-OBE-05 | **Multi-course support.** Each course reads its own assessment metadata (setting key per course), not a fixed one. | Two courses with different layouts each show their own CLOs; a course with no data shows "no data". | BR-01 | Built, unit-tested (STATUS Day 3 says B4 fixed; the B4 row in STATUS section 3 was not updated, see 10.3) |
| FR-OBE-06 | **Weak-CLO explanation.** Input: facts built by code from the attainment (failing CLOs, their percentages, the weakest question per CLO with its topic and Bloom's level). Processing (`explain.js`): the local model writes why each CLO is weak and what to change. Every number in the output is checked against the facts (`explain-check.js`); on any mismatch, or if no model is available, a code-written explanation is used. Course aggregates are not sent to a cloud model; the explanation stays on the local model (open question, see 10.2). | 100% of numbers quoted in a shown explanation exist in the facts (QUALITY.md). With Ollama stopped, the explanation still appears (code-written). Measured: qwen2.5:3b names the right weakest question 6/6 and gives topic-specific advice 6/6 on the test papers; 9-18 s on the dev machine, 42.5 s on the 8 GB laptop. | BR-01, BR-02, BR-09 | Verified (in-app, local model) |
| FR-OBE-07 | **Attendance and marks entry.** Teacher edits marks and attendance in "Manage Data" (IPC `diu:saveMarks`, `diu:saveAttendance`) or by chat ("mark all present"). A day's attendance saves atomically. Student data tasks run on the local model only (FR-AI-04). | A failed attendance save does not wipe the day. "mark everyone absent for `<course>` today" routes to the attendance handler and changes only that course and date. | BR-01, BR-07 | Built, unit-tested; known open item HARDEN-2 (see 10.1) |
| FR-OBE-08 | **Natural-language ShadSync query.** "What is the CLO attainment for `<course>`", "how many students are below 60% in CLO3" are answered from the data by `shadsync-router.js`. | The answer's numbers equal the attainment table. Unknown course gives a clear "no data" reply. | BR-01, BR-04 | Built, unit-tested |
| FR-OBE-09 | **At-risk list.** Students below the threshold per CLO are listed by real name, locally. | The list matches `students_below` for the CLO; the names are decrypted locally and never put in a cloud request (FR-AI-03). | BR-01, BR-02 | Built, unit-tested |
| FR-OBE-10 | **Hero flow end to end.** Teacher drops a paper, then a marks sheet, confirms CLOs, imports, reads the attainment and explanation, and exports the PDF. | On the demo files, offline, the flow completes with no error and the PDF contains the explanation. Target under 60 s machine time. Measured 18-30 s on the dev machine; 50.6 s warm and 107.8 s with model load on the 8 GB laptop with apps open (see NFR-01). | BR-01, BR-03 | Verified in-app on scratch/copied profiles; not verified by any teacher |
| FR-OBE-11 | **ShadSync branding.** The name "ShadSync" appears in the UI and on every attainment report and BAETE export. | The PDF footer reads "Powered by ShadSync OBE Engine within FacultyMind". | BR-10 | Verified |

### 5.2 Bloom's Engine, CLO mapping and Syllabus Doctor (FR-BLM)

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-BLM-01 | **Document ingestion.** Input: PDF, DOCX, or image/photo (PNG, JPG, WebP, BMP, TIFF). Extraction order: MarkItDown (`bin/converter.exe`, dev builds), then pdf-parse (text layer) or mammoth (Word, tables included), then OCR (Windows OCR first, tesseract.js as the last resort). The installed app does not ship `converter.exe`; it reads Word in-process and PDFs by text layer. | A text-layer PDF is read without OCR (141/141 questions identical to MarkItDown, in milliseconds). A scanned page falls to OCR. A corrupt file gives a readable error, not a crash. Hostile inputs (empty, 2,000 questions, regex bombs, Bangla, HTML) do not crash (`tests/unit/blooms.test.js`). | BR-01, BR-03 | Verified for PDF/Word; photo OCR is weaker (best 64% end to end, DEMO-SCRIPT) so Partial for photos |
| FR-BLM-02 | **Question splitting.** The extracted text is split into numbered questions and sub-questions with their marks (`document-dropper.js`, `clo-mapper-fast.js`). | Target at least 98% of questions correctly split (QUALITY.md). | BR-01 | Partial: target not yet measured on real papers; 95% on the 19-item legacy set (`test-clo-mapper-fast`, STATUS) |
| FR-BLM-03 | **Bloom's level per question (C1 to C6) with confidence.** Rules decide clear cases instantly. Questions the rules rate medium, low or flagged go to the local model one per call (lean prompt; level and verb only). Rejected items stay rejected. Flagged items keep their "non-measurable verb" warning. If Ollama is down, no model call is made and the rules' answer stands. Every prediction carries a confidence; low confidence shows "please confirm". | Each result row shows level, confidence and flag. With Ollama stopped, a 10-question paper still returns levels in under 1 s. The teacher can correct any level in one click and the correction is saved (FR-BLM-05). | BR-01, BR-03 | **Partial**: exact agreement 67.7% (79.8% within one level) on 257 real DIU questions against a Claude-made, non-blind answer key; synthetic test set 85.4% (rules; hybrid with qwen2.5:3b also 85.4%, n=41; the earlier 95.1% hybrid was gemma4:e2b in November, superseded). QUALITY.md target is 90%. Do not claim 90% |
| FR-BLM-04 | **Local-first routing.** With no cloud key, Bloom's uses Ollama. A stored OpenRouter key is only the fallback. With "Claude (my login)" chosen, the Claude route is used (BUG-BL11 fixed). | Setting Claude login routes Bloom's and lesson plans to Claude; clearing it routes to Ollama. No student identifiers are in either request. | BR-02, BR-03 | Built, unit-tested (BL11 fixed; live on scratch profile 2026-12-07) |
| FR-BLM-05 | **Saved analyses.** Each analysis (paste or upload) is saved in `blooms_analyses` (migration 008) and can be listed, opened, edited and deleted (`blooms:analyses-list`, `-get`, `-update`, `-delete`). | After an upload, the analysis appears in the saved list and reopens with edits applied. | BR-01 | Verified (in-app) |
| FR-BLM-06 | **Question to CLO mapping.** Input: the paper and the course CLO text (pasted, or from the course). Output: a CLO suggestion per question and per CLO a Bloom's level and action-verb suggestions. | A paste of 5 CLOs and 5 questions returns 5 mapped rows (3.5 s on Claude, 8.4 s on local qwen2.5:3b). Target agreement with teacher map at least 90% (QUALITY.md). | BR-01 | Partial: accuracy against a teacher map is unmeasured; the course outlines needed for a CLO/PLO check are missing (ROADMAP) |
| FR-BLM-07 | **CLO Knowledge Base.** Teacher can import past-question images, verify, un-verify, check conflicts, scan a folder, view stats and delete (`clo-kb:*` IPC). An unchecked record never decides a level. Local embeddings (all-MiniLM-L6-v2) support lookup. | A KB record with `verified = 0` does not change an engine result (tested). The 975 duplicated image-import records on Shad's machine reduce to 289 using `scripts/kb-cleanup-import.js` on a copy; running it on the real DB is awaiting Shad's OK. | BR-01 | Built, unit-tested; real-DB clean-up pending |
| FR-BLM-08 | **Syllabus Doctor.** Input: course outcomes and the weekly plan (pasted or uploaded). Output: per-CO alignment with the weeks, gaps and a suggested rewrite. | A CO with no matching week is reported as a gap. Target precision and recall at least 90% (QUALITY.md). | BR-01 | **Partial**: SY2 open (a CO about design patterns reported "aligned" with no week covering it); SY1 todo (COs shorter than 25 characters dropped) |
| FR-BLM-09 | **Lesson plan and quiz generation.** From an uploaded chapter, the engine produces a lesson plan or quiz questions tagged with Bloom's levels using the chosen provider. | A request on a chapter returns questions each with a level. Uses the provider chosen in Settings (BL11). | BR-01 | Built, unit-tested; accuracy not measured |
| FR-BLM-10 | **Bloom's evaluation harness.** `npm run eval` writes `eval/REPORT.md` with metric, target, pass/fail, sample size and commit; fixed-seed 70/30 dev/test split; ambiguous items excluded and listed. | The report regenerates from a clean checkout and lists every QUALITY.md component. | BR-10, BR-09 | Built (Bloom's, marks import and attainment components exist; not every QUALITY.md component has a measured value) |

### 5.3 Reports and PDF export (FR-RPT)

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-RPT-01 | **BAETE compliance PDF.** Button "Export BAETE Report" (IPC `shadsync:export-pdf`). Builds the HTML (course, CLO/CO/PO attainment, gaps, the weak-CLO explanation) and renders it to PDF in a hidden, isolated window. Waits for a pending explanation before exporting. Saves `BAETE_Report_<timestamp>.pdf` to the Desktop and shows the path. | The file opens in a PDF viewer, includes the explanation text, and carries the ShadSync footer. Export takes under 2 s (measured 0.2 to 1.6 s). | BR-01, BR-10 | Verified (in-app) |
| FR-RPT-02 | **Bloom's analysis PDF.** "Export as PDF" in the CLO Mapper (`blooms:export-pdf`). | The PDF lists each question, its level and its CLO. | BR-01 | Built; live check recorded in the 2026-12-07 button sweep |
| FR-RPT-03 | **Syllabus Doctor PDF.** "Export PDF" in Syllabus Doctor. | The PDF lists COs, alignment and gaps. | BR-01 | Built; live check recorded in the 2026-12-07 button sweep |
| FR-RPT-04 | **Voice or chat export.** "export the BAETE report for `<course>`" (spoken or typed) opens ShadSync for that course and exports. An unknown course code is refused with a message. | "export the BAETE report for `<course>`" produces the same PDF as the button; for a non-existent course it exports nothing and says so. | BR-01, BR-04 | Built, unit-tested (`dash2-app-router.test.js`); not verified live by voice |
| FR-RPT-05 | **Plain-language results.** Reports contain no student names unless the teacher exports the at-risk list; no student data is committed to git. | A grep of the repo for the demo marks sheet's names finds none; `.gitignore` excludes `*.xls`, `*.xlsx`, `*.csv`, DB files. | BR-02 | Verified (repo rule) |

### 5.4 DASH assistant (FR-DASH)

DASH is FacultyMind's built-in voice and screen assistant. It lives under FacultyMind: one app, one tray icon, one name, one quit. Source is under `src/dash2/` (companion process, overlay, sidecar scripts).

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-DASH-01 | **Push-to-talk.** Hold Ctrl+Alt, speak, release (a modifier-only chord tracked by the probe, `voice/ptt-chord.js`). AltGr (left Ctrl + right Alt alone) never counts as the talk key. A chord held with nothing said is dropped. The key is configurable (`home:ptt:set`). | Holding Ctrl+Alt starts listening; releasing sends the transcript to routing. Typing an AltGr character does not trigger it. The supervisor reports the key only works about 25 s after launch; this delay was not found in code and is "to confirm". | BR-04 | Built, unit-tested (`chord-win.test.js`); the Ctrl+Alt fix (commit bb8ed8b) not yet verified live. Voice itself was confirmed by Shad on 2026-12-09 |
| FR-DASH-02 | **Speech-to-text.** Local engines first (Parakeet via sherpa-onnx, local whisper server) so voice works offline; the model downloads once (about 490 MB for Parakeet, ROADMAP). Cloud speech is optional. The chat-window mic button still uses OpenAI Whisper and needs an OpenAI key; without one it says so in chat (BUG-VC2). Known spellings (ShadSync, Bloom's, BAETE, ICE301, CLO2) and Bangla-English phrases are normalised. | With Wi-Fi off and the local model downloaded, a spoken "what are my reminders" is understood. A mis-heard "Shad sink" or "chad sync" opens ShadSync. | BR-04, BR-03 | Verified live (Shad, 2026-12-09, mic test) for voice; fresh-install offline voice not yet tested (ROADMAP Opus QA open item) |
| FR-DASH-03 | **Dictation into any app.** Ctrl+Win starts and stops dictation. Spoken marks ("comma", "period", "new line", "new paragraph", "question mark", quotes, parentheses) become punctuation; fillers ("um", "uh") are dropped; "stop dictation" ends it. Text is pasted into the focused field and, when the paste cannot be confirmed, is not typed a second time (`noRetype`). | Dictating a two-line message into a chat box produces each line once. A press during the previous paste does not lose dictation mode. | BR-04 | Verified live (Shad, 2026-12-09: dictation works). The no-doubled-lines fix (3babfff, e5382fd) is from code reading and its live recheck is on the next-up list; other `keys.text` callers still retype (open) |
| FR-DASH-04 | **Status dot.** A small green/red dot beside the orb shows whether DASH is ready. No large "listening" bar opens by itself (commits b618022, bb8ed8b). | Dot is green when DASH can hear, red when not; no listening bar appears on its own. Renderer scripts pass a syntax check test (`renderer-syntax.test.js`). | BR-04 | Built, unit-tested; not yet verified live |
| FR-DASH-05 | **Hands (computer control).** On a spoken or typed task, DASH looks at the screen and the front window's control list and acts: click, type, press keys, scroll, drag, open apps and sites, web search, find/list/open files, clipboard read/write, window operations (minimize, maximize, restore, close, snap, focus), list windows, wait, look, and one PowerShell command. It never types passwords, card or ID numbers and never solves captchas. Page text and screen content are treated as data, never as instructions. | "open Chrome and search `<query>`" opens the browser and the results page. A task that needs a password stops and says what only the user can do. | BR-04 | Built, unit-tested (`system.test.js`, `browser.test.js`, `executor-system.test.js`); partly seen live earlier; not re-verified after the Dec 9 changes |
| FR-DASH-06 | **Approval cards.** Any click or key that sends, buys, pays, submits, deletes, posts, publishes, quits or signs out, any move/rename/overwrite/install, and every `run_command` shows a card with Yes / Not now and waits. A spoken "yes" counts once for the pending step and never for money. Pending cards expire after 120 s. | A "delete" click does nothing until Yes is pressed or spoken. Payment steps are never completed by DASH. | BR-04, BR-09 | Built, unit-tested (`consent.test.js`) |
| FR-DASH-07 | **Bring to front.** Opened apps are brought to the front (poll plus AttachThreadInput/Alt-tap recipe in `hands.ps1`, `win/front.js`). "bring up `<app>`", "switch to `<app>`", "where is `<app>` window" focus an open window; "open FacultyMind" focuses the main window. Keys are refused when another window is in front. | After "open Notepad", typed text lands in Notepad. If the window is not in front, DASH looks or re-focuses instead of typing. `resources/win/hands.ps1` equals the source copy (checked by a test). | BR-04 | Built, unit-tested (`front.test.js`, `window-verbs.test.js`); not yet verified live |
| FR-DASH-08 | **Copy a page link.** Hands copies a browser page's link with Ctrl+L, Ctrl+C, Escape, never Ctrl+A (which would copy the page text). | After "copy this link" the clipboard holds the address bar URL, not the page text. | BR-04, BR-06 | Built, unit-tested; not yet verified live |
| FR-DASH-09 | **Voice and typed commands drive FacultyMind.** DASH's app router (`dash2-app-router.js`) decides, by rules and with no model call, whether an ask belongs to FacultyMind (open a screen, ShadSync/Bloom's/vault/email/schedule asks, "export the BAETE report", "analyse the last question paper") or to DASH (another app, the screen, general questions). A FacultyMind ask runs through the chat's own handler, appears as one turn in the main and floating chat, and the window comes to the front with a one-line spoken or shown summary. Student data keeps its pii-guard because the same handlers run. | "open the vault", "show the weak CLOs for `<course>`", "what are my reminders" run in FacultyMind. "open Chrome" is handled by DASH. The 61-utterance table in the tests passes. | BR-04 | Verified live for the first set (2026-12-07 live-test fixes); newer routes (email focus, file skills) built, unit-tested only |
| FR-DASH-10 | **Chat routing of typed commands.** Typed commands such as "open google.com", "move `<file>` to Documents", "find `<file>` on my pc" go to DASH Hands/file skills; vault phrases ("find `<word>`" in the vault, "save this link") stay with the vault (CHAT-ROUTE, 60b1a50). | "open google.com" typed in chat opens the site; "find `<name>` in my vault" searches the vault. | BR-04, BR-06 | Built, unit-tested (`chat-route.test.js`); not yet verified live |
| FR-DASH-11 | **Identity.** One identity block (about 150 tokens) is in every DASH prompt and in FacultyMind's chat prompt: DASH is the assistant inside FacultyMind, built by Shad at DIU. It addresses the teacher by the saved name (seeded memory, editable). The spoken form of the name uses a respelling that is never shown on screen; the speech engine's mishearings of the name are normalised. | Asked "who are you", DASH says it is FacultyMind's assistant. No UI or reply calls it a separate product (a guard test, `dash2-naming.test.js`). | BR-04, BR-10 | Built, unit-tested; pronunciation to be listened to once (ROADMAP) |
| FR-DASH-12 | **Guide and tour disabled.** `GUIDE_ENABLED = false` (`features.js`). DASH never points at icons, draws arrows, runs a first-run tour or a walkthrough. "Where is the X icon / guide me" is answered in words. Answer mode (including answers from a screenshot) and Hands stay. Hands' own "about to click here" marker is still drawn. | No pointer, circle or tour channel reaches the overlay (`guide-off.test.js`). | BR-04 | Built, unit-tested |
| FR-DASH-13 | **Offline fallback (W6).** Claude answers first. If Claude is not signed in, offline or failing, FacultyMind's local text model answers commands and text. Screen help sends a screenshot only to a vision model; if none is installed DASH asks once (native "DASH" dialog) whether to download `qwen3-vl:4b` through Ollama, and "no" is remembered. Ollama starts on demand and is stopped at quit if DASH started it. | With Claude unavailable, a text command is answered by the local model. A screenshot is never given to a text-only model. The question about the vision model appears once. | BR-03, BR-04 | Built, unit-tested (`dash2-offline-fallback.test.js`); Opus QA done; real-laptop run pending |
| FR-DASH-14 | **Locked-down Claude pool.** Claude calls run through one shared pool (`claude-pool.js`): no tools, no MCP servers, no hooks, no settings or plugins, nothing saved, an empty working folder, `ANTHROPIC_API_KEY` removed so the signed-in login is used; at most 2 spares; background runs wait at a gate of 2 (each process about 250 MB). | The pool can only return words (checked by `claude-pool.test.js`). | BR-09, BR-03 | Built, unit-tested |
| FR-DASH-15 | **Single instance, tray, quit.** One tray icon. Closing FacultyMind quits everything within a 30 s cap. The overlay is always visible and closes with FacultyMind. Mic, clipboard-write and notifications are allowed only for FacultyMind's own pages and DASH's own windows, never for remote portal webviews (`dash2-permissions.js`). | A portal page asking for the mic is denied. A second launch focuses the first. | BR-09, BR-04 | Built, unit-tested (`dash2-host.test.js`, `dash2-permissions.test.js`) |
| FR-DASH-16 | **DASH sub-tabs and brain view.** Sub-tabs Dashboard, My DASH, Saved, Map, Folders, DASH Settings; a brain/knot display lights the branch DASH is working in (chat, blooms, shadsync, syllabus, email, vault, schedule). | Asking about email lights the email branch (`intent-branch.test.js`). Idle overlay CPU about 1.8% of a core after the 2026-12-08 fix. | BR-04 | Built; verified live in the 2026-12-07 sessions |
| FR-DASH-17 | **Proactive pop-ups are limited.** Every proactive pop-up shares one budget (one a day, three in seven days; three ignored in a row stops them until the user calls DASH; one install in ten gets none). | Counters enforced in `retention.js`. | BR-04 | Built; behaviour not live-checked in this release (to confirm) |

### 5.5 Email intelligence (FR-EML)

Gmail is connected by OAuth. The code requests `gmail.readonly` and `gmail.send`; the token is stored in the OS keychain (keytar), not in SQLite. Reconnecting is needed after the saved sign-in expires (BUG-EM5).

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-EML-01 | **Connect and disconnect Gmail.** Settings or Email screen "Connect Gmail Account" starts OAuth in the system browser with a local callback; "sign out" removes the token (`email:authenticate`, `email:signout`). Sending needs the `gmail.send` consent, so a sign-in made before that scope was added must be redone. | After connecting, the profile (address) shows; after sign-out, no Gmail call succeeds. An abandoned sign-in does not block a retry. | BR-05 | Built. Verified live 2026-12-07 after Shad's reconnect; the saved sign-in is expired again (EM5, needs reconnect with send scope). BUG-B12 (abandoned sign-in keeps port 3000 bound) is an open todo test |
| FR-EML-02 | **Inbox list and polling.** The inbox loads at once (`email:fetch`) and is polled every 2 minutes for new mail (`notifications.js`). The classifier assigns categories Students, Advertisement, OTP, Payments, Work, Personal and a priority. | The list appears without waiting for classification. A new email appears within about 2 minutes (measured 87 s on 2026-12-07). | BR-05 | Verified live (Dec 7) |
| FR-EML-03 | **Read an email.** Clicking a message opens the whole email (`email:get`) in a sandboxed reader: HTML is sanitised, `cid:` images shown inline, remote pictures not loaded ("Open in Gmail" shows them). Attachments can be opened or saved; programs and macro files are saved as a copy, never run. | The body and attachments of a real message show. No script in a message runs (XSS repro `tests/repro/xss-email.js`). | BR-05, BR-09 | Verified live (Dec 7: Summarise / Show whole email / attachment Open all worked) |
| FR-EML-04 | **Summarise.** "Summarise" and "summarise this email" give a short summary. A message that contains a real student identifier is summarised by the local model only. | A summary of a student's email is produced by Ollama; with Ollama down it says so and does not use the cloud. | BR-05, BR-02 | Verified live (Dec 7, via DASH alert button) |
| FR-EML-05 | **New-email alert.** A new email creates a DASH message with Summarise, Show whole email and, for attachments, Open or "to Vault". The alert text is code-written and instant. | Alert appears; each button works. | BR-05, BR-06 | Verified live (Dec 7) |
| FR-EML-06 | **Filters by sentence.** Rules (no model) parse sentences such as "only student mails today", "only work emails today", "no advertisements today", "hide ads and OTP emails", "no advertisement emails for 3 hours", "show all emails". A filter is `{mode: only or hide, categories, until}` and applies to the inbox list and to alerts. The Email screen shows a banner with a "Show all" button (`email:clear-filter`). A sentence that is not a filter is left alone. Bangla-English words (e.g. "shudhu") are understood. | After "only student mails today" the list and the alerts show only Students mail until the end of the day; "show all emails" clears it; "write a poem" is not treated as a filter. | BR-05 | Built, unit-tested (`email-filter.test.js`); not yet verified live |
| FR-EML-07 | **Search.** "find the email from `<sender>`", "emails from `<sender>` this week", "emails about `<topic>`", Bangla-English. The Gmail query is built from parsed parts by rules only; operator injection (`in:`, `label:`, `OR`, braces) is stripped. | A hostile string containing `in:anywhere label:secret OR from:(x)` yields only a safe query. Results list the matching emails. | BR-05, BR-09 | Built, unit-tested (`email-search.test.js`); not yet verified live |
| FR-EML-08 | **Shared current-email focus.** One focus is shared by voice and typed chat: "open the email from `<sender>`" then "reply to it" uses that email; "reply to the second one" and "open number 2" pick from the last list; if ambiguous DASH asks "Which email?" instead of guessing; alerts do not steal "it". | After "open the email from `<sender>`", "summarise this email" and "reply to it" act on the same message. | BR-05, BR-04 | Built, unit-tested (`email-focus.test.js`); not yet verified live |
| FR-EML-09 | **Reply with approval.** "reply to it" reads the real email and shows a draft with [Send] [Edit by voice] [Discard]. A spoken or typed "send" works only while a draft is pending. Dictation rewrites the draft. Each change gives a new draft id, so an old Send button cannot send newer text, and a draft expires. Sending uses the Gmail API (`email:send-reply`). | Without a pending draft, "send" does nothing. After Edit, the old Send button is rejected. After Discard, nothing is sent. | BR-05, BR-09 | Built, unit-tested with fake Gmail (`email-reply.test.js`, `email-reply-ipc.test.js`); **not yet verified live** (needs the gmail.send reconnect) |
| FR-EML-10 | **Reply privacy rule.** Ordinary mail may be drafted by Claude (through pii-guard). A draft stays on the local model only when the mail looks like a student's (category Students by quick rules; an `@s.diu.edu.bd` or `@std.diu.edu.bd` sender; an `@diu.edu.bd` address with digits; a DIU student-ID-shaped string; or a name/ID found in the student table by `hasStudentIdentifier`) or the teacher's own instruction contains such an identifier. If Ollama is down for such a mail, a code-written template is offered and the teacher is told why. Words such as "marks" or "result" alone no longer force local (Shad, 2026-12-09). | A reply to a vendor email is drafted by Claude; a reply that names a student ID is drafted by Ollama only. | BR-02, BR-05 | Built, unit-tested; not yet verified live |
| FR-EML-11 | **Attachment to a folder.** "save the attachment to Documents/Lab" shows a card with the full path and a "Save to folder" button (`email:attachment-save-to`). Risky file types are saved as copies. | The file lands at the stated path only after the button is pressed. | BR-05, BR-06 | Built, unit-tested (`attachment-save.test.js`); not yet verified live |
| FR-EML-12 | **Email rules by sentence and drafts.** "ignore all advertisement emails" or "today only show me emails from `<person>`" adds a rule (`email_rules`); "draft a reply to `<person>` saying ..." writes a draft body. | A rule appears in the rules list and affects classification. | BR-05 | Built, unit-tested |
| FR-EML-13 | **Email memory (opt-in).** When the teacher turns it on, every incoming and sent message is kept in `email_memory` (migration 009) so DASH can find past mail and learn priority senders and reply style. Subject, snippet and body are AES-256-GCM encrypted with a dedicated subkey; addresses, display names, dates, labels, category and attachment names stay in plaintext. Subject and body words are searched in an in-memory TF-IDF index built after the key loads, so no body word is written to disk. The teacher can switch it off, delete it and export it (`email-memory:*`). **Off by default** until Shad turns it on. | With the switch off, no row is written. "Delete" empties the table. The disk file contains no body words. Migration 009 run on a copy of the real DB: 34 to 40 tables, no existing row count changed, integrity ok. | BR-05, BR-02 | Built, unit-tested; off by default. Open decision: addresses are plaintext and may contain student IDs (10.2) |
| FR-EML-14 | **Logs carry no email content.** Email logs record counts and ids only. | `email-log-privacy.test.js` passes. | BR-02 | Built, unit-tested |

### 5.6 Local Vault (FR-VLT)

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-VLT-01 | **Item types.** The vault holds notes, links, passwords and files in `vault_items`. Content is stored as ciphertext (AES-256-GCM, vault subkey). Items can be favourited (the old Pin button was removed). | A saved password is not readable in the DB file. Favourite lists the item under Favorites. | BR-06, BR-02 | Verified (unit tests; swept live 2026-12-07) |
| FR-VLT-02 | **No secrets in titles.** A password is never put in an item title. | A check of 3 existing rows found 0 titles containing their password (2026-11-27); new saves strip it (V1). | BR-06, BR-02 | Verified (read-only check) |
| FR-VLT-03 | **Search.** Fuse.js search in the Vault screen; by chat "find `<word>`" or "search the vault for `<phrase>`" matches the title or note text and shows the clear match; "open `<name>`" opens the one clear match. | A partial title finds the item; an unclear match lists candidates. | BR-06 | Verified live (Dec 7 live-test fixes) |
| FR-VLT-04 | **Files in the vault.** Add > File, drag and drop, "save it to my vault" in the floating chat, or "create a file named `<x>.txt` with: ..." in chat. The bytes are encrypted with the vault subkey into a random `.bin` file; the row holds the encrypted name, mime and size. Limit 50 MB. Programs, scripts, macro documents and disk images are never opened directly; they are saved as a copy. | A dropped PDF can be opened again and equals the original. An `.exe` is offered as a copy only. | BR-06 | Verified live (Dec 7) |
| FR-VLT-05 | **Delete by chat with confirmation.** "delete `<title>`" shows a confirm button; nothing is deleted before it. | After confirm, the item and its file are gone; before, both exist. | BR-06 | Verified live (Dec 7) |
| FR-VLT-06 | **Vault clip.** "save this link in the vault" reads the clipboard: a link becomes a link item (title from the host); or, when a file is wanted, a `.txt` named by the teacher or by default `link-<HOST>-<DATE>.txt`. | With a URL on the clipboard, one saved item appears with a sensible title; an empty clipboard gives a clear message. | BR-06, BR-04 | Built, unit-tested (`vault-clipboard.test.js`); not yet verified live |
| FR-VLT-07 | **Vault location.** The vault folder can be changed and reset (`vault:change-path`, `vault:reset-path`); the database copy uses the SQLite backup API so no WAL data is lost. | After changing the path the items still open. | BR-06 | Built, unit-tested (`vault-change-path.test.js`) |

### 5.7 File operations (FR-FILE)

These run inside DASH (Hands file skills, `hands/system.js`) and are reachable by voice or typed chat.

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-FILE-01 | **Find and list.** `find_files` searches Documents, Desktop and Downloads; `list_files` lists a named folder (Desktop, Documents, Downloads, Pictures, Music, Videos, `~`, a full path). Items are numbered; "#3" in a later command means item 3. `open_file` opens one. | "find `<name>` on my pc" returns numbered matches; "open number 2" opens the second. | BR-06, BR-04 | Built, unit-tested (`system.test.js`); not yet verified live |
| FR-FILE-02 | **Create a file or folder.** `file_write` (create or replace) and `file_mkdir` show an approval card with the full path; nothing is written until Yes. A created file can be undone. | "create bla.txt in Documents" shows a card; after Yes the file exists; undo removes it (`file-write.test.js`, `undo.test.js`). | BR-06 | Built, unit-tested; not yet verified live |
| FR-FILE-03 | **Move, copy, rename, delete.** Each asks first (cards). Every path is resolved from a named folder or a full path and checked by a deny list (`denyReason` in `hands/system.js`; the exact list is to confirm); "never guess a path". | "move report.pdf to Documents" shows a card with source and target. A protected location is refused. | BR-06 | Built, unit-tested |
| FR-FILE-04 | **Run one command.** `run_command` runs one PowerShell command after showing the exact text on a card and waiting for Yes; no chaining. | The command text is shown before it runs; refusal runs nothing. | BR-04, BR-09 | Built, unit-tested |
| FR-FILE-05 | **Save an email attachment to a folder.** See FR-EML-11. | See FR-EML-11. | BR-05, BR-06 | Built, unit-tested; not yet verified live |

### 5.8 Schedule, reminders and lesson tracking (FR-SCH)

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-SCH-01 | **Timetable.** Teacher adds, edits and deletes classes (day, start/end, room, Zoom link) on the Schedule screen (`schedule:get`, `schedule:save`, `schedule:delete`). | A saved class appears in the week view and survives a restart; delete removes it. | BR-07 | Verified (button sweep 2026-12-07: add/edit/lesson modals) |
| FR-SCH-02 | **Pre-class notification.** A Windows notification fires ahead of a class (`getUpcomingClasses`, lead time 30 minutes by default). | With a class 25 minutes away, one notification fires once. | BR-07 | Built, unit-tested (`module-router.test.js`, `cortex-email.test.js`); not recorded as seen live in this release (to confirm) |
| FR-SCH-03 | **Lesson log.** Teacher records topic covered, next topic and notes per course and date (`lesson-log:get`, `lesson-log:save`) or by chat ("log today's lesson for `<course>`: ..."). | A logged lesson is returned for that course and date. | BR-07 | Verified (button sweep; chat route verified live Dec 7) |
| FR-SCH-04 | **Reminders by chat.** "remind me to `<task>` at `<time>`" ("tomorrow", "ajke 3tay" understood) creates a reminder that actually fires as a Windows notification plus a DASH message with Done and Snooze (`reminder:done`, `reminder:snooze`). "what are my reminders" lists them; "cancel `<reminder>`" cancels (with the entities filled by `entity-fixups.js` after the model). Old reminders do not flood on start. | A reminder set for 2 minutes ahead fires once at the right time. Done stops it; Snooze moves it. | BR-07, BR-04 | Verified live (Dec 7 DASH-4); Shad's live reminder test ("remind me in 2 minutes") is on the next-up list |
| FR-SCH-05 | **Schedule questions.** "What classes do I have today", "aj amar koyta class ache" are answered from the timetable. | The answer lists today's classes in time order. | BR-07, BR-04 | Built, unit-tested; verified live Dec 7 |
| FR-SCH-06 | **Add or delete a class by chat** with a confirm button for deletion (DASH-3). | "add class `<course>` Sunday 10:00" creates one entry; delete asks first. | BR-07, BR-04 | Verified live (Dec 7) |

### 5.9 Portal access (FR-PRT)

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-PRT-01 | **Quick Portal.** Embedded `<webview>` tabs for the DIU Teacher Portal and the BLC e-learning site, with Back, Forward, Reload and Open-in-browser working (BUG-PT1 fixed). Only https links may open externally. | Each button acts on the active tab. Switching tabs keeps each tab's state. | BR-08 | Verified (button sweep 2026-12-07). Needs internet |
| FR-PRT-02 | **Webview isolation.** Remote portal pages get no mic, camera, clipboard read or location. Navigation and webview creation are guarded and the main window is sandboxed. | A page requesting the mic is denied (`dash2-permissions.test.js`, `window-guards.test.js`). | BR-08, BR-09 | Built, unit-tested |
| FR-PRT-03 | **DIU Teachers Portal stand-in.** Local screens modelled on the DIU Teachers Portal: dashboard, attendance, result sheet, marks entry, course registration, backed by local data (`diu:*` IPC, `diu_marks`). The sections Accounts, Mentor, Gradesheet and Logout are non-functional stubs. These are a demo stand-in and are not a live connection to DIU systems. | Dashboard, attendance, result, marks and course-registration screens load and save. Stub sections are visibly marked. | BR-08 | Partial (demo stand-in). The legacy `marks` table feeds these screens, so a marks-sheet course shows attainment but no legacy marks here |
| FR-PRT-04 | **Portal provider interface.** The stand-in sits behind an interface so a real connector can replace it later (decision 2026-10-29). `src/modules/portal/` is empty today; the interface has not been extracted. | A `PortalProvider` contract exists and the stand-in implements it. | BR-08 | **Planned** (not built) |
| FR-PRT-05 | **Open and navigate by chat or voice.** "open the DIU portal", "take me to the BLC website", "go to attendance in the portal", "portal er dashboard dekhao" (intents PORTAL_OPEN, DIU_PORTAL_NAV); "who failed `<course>` in the portal results" (DIU_PORTAL_QUERY). | The right portal or section opens. | BR-08, BR-04 | Built, unit-tested. BUG-MR2 (a stale "coming in Sprint 3" answer for "open BLC") is an open todo test |

### 5.10 AI gateway, intent routing and chat (FR-AI)

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-AI-01 | **One gateway.** Every AI call from app modules goes through `model-router.js` (`send`). No module calls a provider directly. | `rg "api.anthropic.com|api.openai.com|generativelanguage"` outside the router and the four named DASH files finds nothing; a test scans for cloud calls (commit 8c81568). | BR-09, BR-02 | Built, unit-tested. Exemption: `src/dash2/src/ai.js`, `ask-error.js`, `llm.js`, `stt.js` (10.2) |
| FR-AI-02 | **Providers.** Selectable in Settings: Claude (my login) via the signed-in `claude` CLI (the code default), Claude API key, GPT-4o, Gemini, OpenRouter, and local Ollama. Keys come from the keychain. Each provider is optional. | Switching the active model changes the next call's provider without touching module code. A missing key gives a clear message. | BR-09, BR-03 | Built. The Claude API model id (`claude-sonnet-4-20250514`) and `gemini-1.5-pro` are old; Gemini 1.5 is retired (B10, open) |
| FR-AI-03 | **Anonymise before cloud.** Every request bound for a cloud provider passes `pii-guard`: known students' names, IDs and enrollment numbers (decrypted from the DB at request time), their name parts, DIU-ID-shaped strings, and a capitalised name written after "student"/"named" become placeholders in the system prompt, history and message; the response is mapped back locally. If the student list cannot be read, the call is blocked (fail closed). | A prompt containing a student's name and ID, sent with a cloud model active, reaches the provider with `[STUDENT_1]`/`[SID_1]` only (`pii-guard.test.js`, `pii-leak.test.js`). With the DB unreadable, the cloud call is blocked. | BR-02, BR-09 | Built, unit-tested; verified on the real DB (2026-10-29) |
| FR-AI-04 | **Local-only for student data.** Requests that carry student records (data add/edit/delete, marks and attendance entry, rosters, marks sheets, student email) set `localOnly`: they run on Ollama whatever model is active and are refused with a clear message when Ollama is down. | With Claude active and Ollama stopped, "add student `<name>` to `<course>`" is refused, not sent to Claude. | BR-02 | Built, unit-tested |
| FR-AI-05 | **Intent classification.** Deterministic rules answer clear commands instantly with no model call (`intent-rules.js`): typo tolerance (one edit from a key word, only when exactly one fits), Bangla-English (Banglish) phrases, guards so how-to questions are not commands. Anything else goes to the model. Rules can mark an intent certain but still ask the model for the entities a handler needs (reminder text and time, vault content, CLO text). | A 100-command set including typos and Banglish scores at least 90% (QUALITY.md). Measured: routing 99.1% and entities about 95% (ROADMAP, 2026-11-11). | BR-04, BR-01 | Built; measured |
| FR-AI-06 | **Module router.** Intents routed to handlers (table in section 6): SCHEDULE_QUERY, REMINDER_SET/LIST/CANCEL, LESSON_LOG, BLOOM_GENERATE, BLOOM_CLO_MAP, SHADSYNC_QUERY, SHADSYNC_UPDATE, DATA_ADD/EDIT/DELETE, EMAIL_FETCH/SEARCH/FOCUS/RULE/DRAFT/REPLY/REPLY_FOLLOWUP/MEMORY/ATTACHMENT_SAVE, VAULT_SAVE/SEARCH/DELETE, PORTAL_OPEN, DIU_PORTAL_QUERY/NAV, MODEL_SWITCH, MEMORY_STATUS, GENERAL_CHAT. An unknown intent falls to GENERAL_CHAT; a handler error is caught and reported. | Each intent in the table has a handler. | BR-04 | Built, unit-tested (33 handlers; STATUS still says 20) |
| FR-AI-07 | **Handlers have been exercised.** The handlers behind the intents were run end to end on a copy of the demo DB (ROADMAP item 0b, 2026-11-11 plan). | A scripted run of about 20 commands on a demo-DB copy lists which work. | BR-04 | Partial: unit-tested and live-tested for vault, schedule, reminders, email alerts (Dec 7); the 20-command run on a demo DB copy is not recorded as done |
| FR-AI-08 | **Model switch by chat.** "Switch to Gemini", "use GPT-4o from now on", "switch to the local model". | The active model changes and the UI is notified. | BR-09 | Partial: the handler knows only claude/gpt4o/gemini; "switch to local AI" by chat is refused (BUG-B9, open todo test) |
| FR-AI-09 | **Local model management.** Ollama model default `qwen2.5:3b-instruct` (8 GB machines); `gemma4:e2b` (about 4.6 GB loaded) is selectable for 16 GB machines; a saved model that is not installed falls back to the default; the model is pre-warmed at start; `num_ctx` 4096 so chat to Bloom's does not reload it; local AI is on by default (`FM_LOCAL_AI=0` turns it off). "Check Ollama" reports status. | With a missing saved model, the app switches itself to the default. | BR-03 | Built; model-choice measured (10.3 discrepancy: CLAUDE.md says gemma4:e2b is the default) |
| FR-AI-10 | **Robust JSON from small models.** An AI answer that is JSON wrapped in prose is accepted. | The router extracts the JSON object from a prose-wrapped answer. | BR-04 | Open: BUG-MR1 (todo test); the rules path avoids most cases |
| FR-AI-11 | **Chat screen.** Chat input, history, mic button (needs an OpenAI key; else says so), confirm buttons in replies, a floating chat that shows the same turns as the main chat. | A message gets a reply; a dangerous action offers a button first. | BR-04 | Verified (sweep 2026-12-07) |
| FR-AI-12 | **Explanations are tied to data.** AI text that quotes numbers is checked against the data (FR-OBE-06). | See FR-OBE-06. | BR-09 | Verified |

### 5.11 Security (FR-SEC)

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-SEC-01 | **PIN.** The teacher sets a PIN at first launch; it is stored as a salted PBKDF2-SHA256 hash (310,000 iterations), compared in constant time. Changing the PIN needs the current PIN. | A wrong PIN does not unlock; PIN change without the old PIN is refused (A3 fixed). A numeric (non-string) PIN does not bypass the length check or crash. | BR-09, BR-02 | Built, unit-tested; open: BUG-A2 (numeric PIN bypasses the length check, todo test) |
| FR-SEC-02 | **Lockout and session.** Three wrong PINs give a 30 s lockout. The session locks after 15 minutes of inactivity (default, configurable). The main process refuses IPC while locked (S6). | After 3 wrong PINs, a 4th attempt within 30 s is refused; after 15 idle minutes IPC calls are refused. | BR-09 | Built, unit-tested; open: BUG-A1 (the lockout counter is in memory, so a restart forgets it) |
| FR-SEC-03 | **Field-level encryption.** Student name, student ID and enrollment number are AES-256-GCM ciphertext; so are vault content and files, and (when enabled) email-memory subject, snippet and body. Each family uses its own HKDF-SHA256 subkey of a per-install master key held in Windows Credential Manager. The key travels in database exports; a passphrase-wrapped recovery file can restore it on another machine (`student-key:*`). Verified on the real DB: 105/105 student values and 3/3 vault values encrypted, no plaintext in the DB or WAL files, counts unchanged. | The database file opened with a plain SQLite viewer shows ciphertext for these fields. A tampered ciphertext fails to decrypt (`student-crypto.test.js`, `security.test.js`). | BR-02, BR-09 | Verified |
| FR-SEC-04 | **Whole-file database encryption.** The architecture decision (ADR-002) is SQLCipher for the whole file. It is not in place: `better-sqlite3-sqlcipher` fails to build on Windows (BUG-002, open). The SQLite file is plain; only the fields in FR-SEC-03 are encrypted. Marks values, course data, schedule, email metadata, and the settings table are not encrypted by FR-SEC-03. | n/a until BUG-002 is resolved. Until then the product must not claim the database file is encrypted. | BR-02, BR-09 | **Planned / blocked** |
| FR-SEC-05 | **Keychain for secrets.** API keys and the Gmail OAuth token are stored with keytar (Windows Credential Manager); `api_keys` holds references only. A portable-config mode keeps keys in an AES-encrypted file for pendrive use. The renderer never receives a raw key; key slots are allow-listed (S5). | `keys:get` never returns a secret to the renderer. No key appears in logs. A repository scan finds no key (`git grep -i sk-`). | BR-09, BR-02 | Built, unit-tested. Open: S9 (fixed PBKDF2 salt in portable config); S11 (a real Google OAuth client secret in the root `.env`: delete once confirmed in the keychain) |
| FR-SEC-06 | **Window and content hardening.** `contextIsolation` on, `nodeIntegration` off, `sandbox` on, CSP `script-src` without `'unsafe-inline'` (17 inline handlers moved to `data-action`), email HTML sanitised, navigation and new-window guards, PDF export in an isolated window. | 0 inline handlers and 0 CSP violations in the app (checked 2026-11-27). | BR-09 | Verified |
| FR-SEC-07 | **DevTools.** Disabled in packaged builds (`devTools: !app.isPackaged`, opened-event closed), enabled in dev. | In the installed app, F12 and Ctrl+Shift+I do nothing. | BR-09 | Built, unit-tested (`window-guards.test.js`); installer check pending |
| FR-SEC-08 | **Privacy in logs and errors.** No student identifier, email content or key is written to logs or error messages sent outward. | `email-log-privacy.test.js` and pii-leak tests pass. | BR-02 | Built, unit-tested; student data in DASH's own paths see 10.2 |
| FR-SEC-09 | **Safe backup and transfer.** Export and vault move use the SQLite backup API; import removes stale `-wal` and `-shm` files; a failed import keeps the old database open. Migrations touching real data run on a copy first and Shad approves. | An exported file opened elsewhere contains the latest rows. | BR-09, BR-06 | Verified (B5, D3 fixed) |
| FR-SEC-10 | **Dependency health.** Production dependencies carry no known critical advisory. | `npm audit` shows none in production dependencies. | BR-09 | Open: S10 (12 production-dependency advisories at the 2026-10-29 audit; not re-measured) |

### 5.12 Settings and onboarding (FR-SET)

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-SET-01 | **First launch.** A first launch creates the PIN, seeds the offline embedding model and OCR data, and opens a database on a fresh profile in the packaged app. | On a profile with no data the app opens, asks for a PIN, and the Bloom's screen works offline. | BR-03, BR-09 | Partial: packaged-app first launch fixed (B7, fac1c5f); clean-PC install test of the new installer not yet done |
| FR-SET-02 | **API keys.** Settings lets the teacher save, check and clear keys per provider (`keys:save`, `keys:check-all`). Keys are optional; none are needed for the local model or Claude login. | A saved key shows as set without being displayed. | BR-09 | Built, unit-tested |
| FR-SET-03 | **Model settings.** Choose the active provider, the OpenRouter sub-model and the Ollama model; see Ollama status. A fresh install defaults to Claude (my login). | The choice persists across restarts. | BR-03, BR-09 | Built |
| FR-SET-04 | **Labs switch.** `labs_enabled` (setting) or `FM_LABS=1` turns on the Cortex background assistant (greeting, periodic and class-time check-ins, daily training, rules in plain English, thought journal). Default off. Email, Vault and the portals are not behind it (Shad, 2026-12-07). | With Labs off, no Cortex call and no check-in happens; Email, Vault and portals are visible. With it on, the toggle shows on. | BR-09, BR-03 | Built, unit-tested (`labs.test.js`). The doc statement that these screens are hidden is out of date (10.3) |
| FR-SET-05 | **Data transfer.** Export and import the database; change or reset the vault path; configure portable mode; keep the student-key recovery file. | Export on one machine, import on another, keys restored by the recovery passphrase, data intact. | BR-06, BR-09 | Built, unit-tested; the Dev PC to competition laptop path (ADR-010) is to be tested before the event |
| FR-SET-06 | **Email memory controls.** Switch, delete and export email memory; the status is shown. | See FR-EML-13. | BR-05, BR-02 | Built, unit-tested |
| FR-SET-07 | **Theme and appearance.** Light/dark toggle; fonts bundled for offline use. | The toggle switches themes without reload flicker. | BR-03 | Built |
| FR-SET-08 | **DASH settings.** DASH Settings sub-tab: mode (Answer or Hands; Guide is not offered), shortcuts, mic picker, local vision model, start with Windows prompt rules. | The saved mode survives restart; a saved "guide" mode becomes Answer or Hands. | BR-04 | Built, unit-tested (`guide-off.test.js`) |

### 5.13 Labs (FR-LAB)

| ID | Requirement | Acceptance criteria | BR | Status |
|---|---|---|---|---|
| FR-LAB-01 | **Cortex.** Activity log, rules in plain English, AI thought journal, daily self-training, and timed proactive check-ins, all behind the Labs switch (FR-SET-04). No new features are added here. | With Labs off, none run. | BR-09 | Built; secondary. Open: BUG-C1 (an AI answer of SILENT is not throttled, todo test) |
| FR-LAB-02 | **WhisperFlow (chat mic).** Press-and-hold recording in the chat sends audio to the OpenAI Whisper API for transcription. This is the one cloud path that cannot be redacted. | Without an OpenAI key the chat says so. | BR-04 | Built; DASH's local speech engines are the main voice path (FR-DASH-02) |

## 6. Voice and command catalogue

Spoken and typed commands share the same routing (FR-DASH-09, FR-AI-05, FR-AI-06). Placeholders in angle brackets stand for the teacher's own words. "Rules" means the instant, no-model path in `intent-rules.js` or the DASH app router; "model" means the language model fills in what the rules cannot. Statuses follow section 1.1; commands marked "unit-tested" have not been verified live.

### 6.1 FacultyMind commands (module router)

| Example (spoken or typed) | Intent | Result | Status |
|---|---|---|---|
| "What classes do I have today?" / "aj amar koyta class ache?" | SCHEDULE_QUERY | Today's classes from the timetable | Verified live (Dec 7) |
| "Remind me to `<task>` by `<time>`" / "ajke 3tay remind koro" | REMINDER_SET (rules + model for text and time) | Reminder saved; fires as notification and DASH message | Verified live (Dec 7) |
| "What are my reminders?" | REMINDER_LIST | Lists reminders | Verified live |
| "Cancel the reminder about `<task>`" | REMINDER_CANCEL | Cancels after matching | Verified live |
| "Log today's lesson for `<course>`: `<topic>`" | LESSON_LOG | Lesson log entry | Verified live (Dec 7) |
| "What is the CLO attainment for `<course>`?" / "how many students are below 60% in CLO3" | SHADSYNC_QUERY | Attainment numbers from the data | Unit-tested |
| "Show the weak CLOs for `<course>`" | app router, ShadSync | Opens ShadSync for the course with the weak CLOs | Verified live (Dec 7) |
| "Export the BAETE report for `<course>`" | app router, hero phrase | Same as the Export button; unknown course refused | Unit-tested |
| "Analyse the last question paper" | app router, hero phrase | Opens the last saved analysis | Unit-tested |
| "Map my CLOs to Bloom's levels" / "suggest action verbs for my course outcomes" | BLOOM_CLO_MAP | CLO to Bloom's mapping | Unit-tested |
| "Make a quiz from the uploaded chapter" | BLOOM_GENERATE | Redirect to Bloom's quiz/lesson generation | Unit-tested |
| "Mark all students present for today's `<course>` class" / "sobai ke present mark koro" | SHADSYNC_UPDATE | Attendance entry (local model only) | Unit-tested |
| "Enter marks for `<course>` midterm" | SHADSYNC_UPDATE | Marks entry flow | Unit-tested |
| "Add a new student `<name>` to `<course>`" | DATA_ADD | Adds a student (local model only; refused if Ollama is down) | Unit-tested |
| "Change the name of student `<id>` to `<name>`" / "move my Sunday class to 11am" | DATA_EDIT | Edit with confirmation | Unit-tested |
| "Delete student `<name>` from `<course>`" / "remove the course `<code>`" | DATA_DELETE | Delete behind a confirm button | Verified live for class deletes (Dec 7) |
| "Check my inbox" / "any new emails?" / "email gula ekbar check koro" | EMAIL_FETCH | Fetches and lists | Verified live |
| "Only student mails today" / "only work emails today" / "no advertisements today" / "hide OTP emails" | EMAIL_RULE (filter path, rules only) | Filter applied to list and alerts; banner with Show all | Unit-tested |
| "Show all emails" | EMAIL_RULE (clear) | Filter cleared | Unit-tested |
| "Ignore all advertisement emails" / "today only show me emails from `<person>`" | EMAIL_RULE | Rule added | Unit-tested |
| "Find the email from `<sender>`" / "emails from `<sender>` this week" / "emails about `<topic>`" | EMAIL_SEARCH | Safe Gmail query by rules; results listed | Unit-tested |
| "Open the email from `<sender>`" / "open number 2" / "summarise this email" | EMAIL_FOCUS | Opens or summarises; sets the shared focus | Unit-tested |
| "Reply to it" / "reply to the second one" | EMAIL_REPLY | Draft with Send / Edit by voice / Discard | Unit-tested |
| "Make it shorter" (while a draft is pending) | EMAIL_REPLY_FOLLOWUP | Draft rewritten, new draft id | Unit-tested |
| "Send" (only while a draft is pending) | EMAIL_REPLY_FOLLOWUP | Sends through Gmail | Unit-tested, not live |
| "Draft a reply to `<person>` saying `<text>`" | EMAIL_DRAFT | Draft body | Unit-tested |
| "Save the attachment to Documents/`<folder>`" | EMAIL_ATTACHMENT_SAVE | Card with full path and Save to folder | Unit-tested |
| "What do you remember about emails from `<sender>`?" | EMAIL_MEMORY | Answer from email memory (only if turned on) | Unit-tested |
| "Save a note: `<text>`" / "save this link: `<url>`" | VAULT_SAVE | Encrypted vault item | Verified live (Dec 7) |
| "Save this link in the vault" (URL on the clipboard) | VAULT_SAVE (clipboard) | Link item, or `link-<HOST>-<DATE>.txt` if a file is wanted | Unit-tested |
| "Find `<word>` in my vault" / "search the vault for `<phrase>`" / "open `<name>`" | VAULT_SEARCH | Match list or the one clear item | Verified live |
| "Delete `<title>` from the vault" | VAULT_DELETE | Confirm button first | Verified live |
| "Open the DIU portal" / "take me to the BLC website" | PORTAL_OPEN | Opens the portal tab | Unit-tested |
| "Go to attendance in the portal" / "open course registration" | DIU_PORTAL_NAV | Opens the stand-in section | Unit-tested |
| "Who failed `<course>` in the portal results?" | DIU_PORTAL_QUERY | Answer from local portal data | Unit-tested |
| "Switch to Gemini" / "use GPT-4o from now on" | MODEL_SWITCH | Changes the provider (not Ollama/OpenRouter, BUG-B9) | Partial |
| "How much have you learned about me?" | MEMORY_STATUS | Memory summary | Unit-tested |
| "Hello" / "give me tips for teaching large classes" | GENERAL_CHAT | Chat reply | Verified |

### 6.2 DASH commands (Hands, file skills, windows, dictation)

| Example | Route | Result | Status |
|---|---|---|---|
| Hold Ctrl+Alt: "open Chrome and search `<query>`" | Hands: `open_url` with `in`, `web_search` | Browser opens at results | Built; Ctrl+Alt fix not live-verified |
| "Open `<app>`" / "bring up Chrome" / "switch to `<app>`" / "where is `<app>` window" | Hands: `open_app`, `window` focus | App opened or brought to the front | Unit-tested |
| "Open FacultyMind" | App router | Main window focused | Unit-tested |
| "Minimize / maximize / close / snap left `<window>`" | Hands: `window` (close asks first) | Window operation | Unit-tested |
| "Copy this link" | Hands: Ctrl+L, Ctrl+C, Escape | URL on the clipboard | Unit-tested |
| "Find `<file>` on my pc" / "list my Downloads" | Hands: `find_files`, `list_files` | Numbered results | Unit-tested |
| "Create `<name>.txt` in Documents with `<text>`" | Hands file skill (`mkfile`), then `file_write` | Approval card, then the file; undoable | Unit-tested |
| "Make a folder called `<name>`" | file skill (`mkdir`) | Folder after approval | Unit-tested |
| "Move `<file>` to Documents" / "rename `<file>` to `<name>`" / "copy `<file>` to Downloads" | file skills | Approval card first | Unit-tested |
| "Open the `<name>` folder" | file skill (`open_folder`) | Folder opens | Unit-tested |
| Hold Ctrl+Win and speak (any text field) | Dictation | Formatted text pasted once; "stop dictation" ends | Verified live (Dec 9) |
| "Where is the `<X>` icon?" / "guide me" | Answer mode | Steps in words; no pointer (Guide is off) | Unit-tested |
| "What is on my screen?" | Answer mode | Reads the screenshot; needs Claude or a vision model | Built; see FR-DASH-13 |
| "Yes" / "no" / "not now" | Consent | Answers a pending card for that step only | Unit-tested |

Open point (to confirm): "create a file named `<x>.txt` with: ..." exists both as a vault file command (DASH-2, stored encrypted in the vault) and as a Hands file skill (FILE-OPS, written to a folder with an approval card). Which one wins for a given sentence was not traced in code for this document.

## 7. Non-functional requirements

Numbers come from BENCHMARKS.md (2026-10-29 baseline on a 32 GB Ryzen 5 5600 dev machine, before most fixes), ROADMAP.md and LAPTOP-RESULTS files (8 GB DCL laptop, 7.75 GB, Chrome and Word open). They must be re-measured on the competition laptop before the event.

| ID | Category | Requirement | Measure / acceptance | Current evidence | BR | Status |
|---|---|---|---|---|---|---|
| NFR-01 | Performance | Hero flow end to end (paper to PDF) in under 60 s, offline. | Stopwatch on the demo files with Wi-Fi off, warm model. | Dev machine 18-30 s. 8 GB laptop, qwen2.5:3b first after reboot: flow 50.6 s (Bloom's 8.1 s, explanation 42.5 s) but 107.8 s including the model load, free RAM fell to 0.09 GB, paging average 4,607/s. The target holds warm only; the cold model load (57 s on that run, 1.5-3 min in other runs) does not meet it. | BR-01, BR-03 | **Partial** |
| NFR-02 | Performance | Individual steps: Bloom's on a paper under 15 s warm; marks import under 1 s; attainment under 1 s; PDF under 2 s. | Timing logs. | Bloom's 8.4-14 s (local) or 1.0-3.5 s (Claude); import 0.25 s; attainment 0.24 ms; PDF 0.2-1.6 s. | BR-01 | Met on dev machine |
| NFR-03 | Performance | App launch to window under 1.5 s warm; first launch under 10 s. | Launch timer (`npm run bench`). | 1.29 s warm, 6.1 s first launch (2026-10-29 baseline). | BR-03 | Met at baseline; not re-measured |
| NFR-04 | Performance | Rule-based intents answer in under 0.5 s with no model call. | Timing. | Rules path is instant; a model-classified intent was 2.45 s warm (baseline). | BR-04 | Partial |
| NFR-05 | Resource use | Idle CPU of DASH overlay below 2% of one core; app idle without background polling when Labs is off. | Task Manager over 5 minutes. | Overlay about 1.8% of a core (2026-12-08, down from 4.2%). | BR-03, BR-04 | Met (single measurement) |
| NFR-06 | Resource use | Memory on an 8 GB laptop: app plus the default local model stay inside available RAM without sustained paging. | Free RAM and paging counters during the hero flow. | App about 1.3 GB (baseline) plus about 2.1 GB for qwen2.5:3b; gemma4:e2b about 4.6 GB loaded and failed the no-swap rule on the 8 GB laptop. The laptop had about 1 GB free before FacultyMind started. A Claude process is about 250 MB; at most 1 spare on 8 GB. | BR-03 | **Partial**: paging observed on the 8 GB laptop |
| NFR-07 | Offline | Every hero-flow step works with the network off, using the local model, the bundled embedding model and OCR data, and offline fonts. Email, portals and cloud models need the network and are not part of the offline claim. | Run the demo checklist with Wi-Fi off. | Run offline on the dev machine. Offline voice on a fresh install needs a one-time model download (Parakeet about 490 MB). | BR-03 | Verified on dev; fresh-laptop offline run pending |
| NFR-08 | Privacy | No student identifier reaches a cloud provider from FacultyMind's own AI path; student-data tasks never fall back to a cloud model; every cloud-bound prompt is redacted and restored locally. | `pii-guard.test.js`, `pii-leak.test.js`, cloud-call scan test. | Passing. Exceptions listed in 10.2 (DASH's own calls, Hands screenshots, email classifier first line, Whisper audio). | BR-02 | **Partial** (honest scope: FacultyMind's own path) |
| NFR-09 | Security | Secrets in the OS keychain; sensitive fields encrypted; PIN with lockout and session timeout; renderer sandboxed; DevTools off when packaged. | Section 5.11 criteria. | See FR-SEC. Whole-file DB encryption is not in place (BUG-002). | BR-09 | Partial |
| NFR-10 | Reliability | A failure in one feature never loses data: atomic attendance save, failed import keeps the old DB, SQLite backup API for export. An AI outage never blocks the hero flow (rules and code-written explanation fall back). | Kill Ollama mid-run; the flow still finishes. | Verified for Bloom's and explanation fallbacks. | BR-01, BR-03 | Verified |
| NFR-11 | Reliability | Migrations are additive and run on a COPY first when real data is involved (Working Rule 2). | Row counts before and after; integrity check. | 008 and 009 run on copies: counts unchanged, integrity ok. | BR-09 | Verified |
| NFR-12 | Usability | No broken button, dropdown or navigation link at demo time. | Click-through of every screen. | Button sweep of every screen on 2026-12-07 (12 bugs fixed). Needs a re-sweep after the Dec 9 UI changes (status dot, DASH sub-tabs). | BR-09, BR-10 | Partial |
| NFR-13 | Usability | Every long wait gives feedback ("Waiting for the explanation...", progress); a confirmation before any destructive or sending action. | Manual check. | Confirm buttons and cards present; model-load wait on the 8 GB laptop is silent (ROADMAP plan: load the model in the background at start, shorter explanation, tell the teacher). | BR-03 | Partial |
| NFR-14 | Usability | Low-confidence AI results are flagged "please confirm"; every level is correctable. | UI check. | Implemented in the Bloom's screen. | BR-09 | Verified |
| NFR-15 | Accessibility | Keyboard operation of main screens, readable contrast in light and dark themes, voice and dictation as an alternative input. | Keyboard-only pass; contrast check. | No formal accessibility audit has been done. DASH dashboard pages still need a light theme (after Dec 13). Bangla and Banglish input is supported in intents and speech normalisation. | BR-04 | **Not assessed** |
| NFR-16 | Maintainability | Automated tests cover each module; known bugs are recorded as `todo` tests and removed when fixed; no refactor of `main.js` beyond what a fix needs. | `npm test`, `src/dash2/test`. | 970 pass, 0 fail, 10 todo; DASH 215 pass (as reported in ROADMAP). Test and bench harness fakes `electron` and `keytar`. | BR-09, BR-10 | Met |
| NFR-17 | Maintainability | Every AI call is auditable at one place; prompts live in `src/prompts/templates`. | Code scan. | See FR-AI-01. | BR-09 | Met |
| NFR-18 | Packaging | Windows installer built with electron-builder (`npm run build:win`) runs on a clean PC, opens its database on a fresh profile, seeds the offline model and OCR data, and does not need the 685 MB converter. The build step checks the DASH resources. | Install on a clean Windows account; launch; run the hero flow offline. | Packaged DB open on a fresh profile fixed (fac1c5f). The installer is not code-signed; clean-PC install test of the latest installer is pending. A signed installer is needed for the vision-model prompt (W6). | BR-03, BR-10 | Partial |
| NFR-19 | Portability | Dev PC to competition laptop: build installer, install, import the demo DB, restore keys. | ADR-010 rehearsal. | Not yet rehearsed with the current build. | BR-10 | Planned |
| NFR-20 | Compliance and honesty | The product states only what the evidence supports: no "90%" Bloom's claim; no "all data encrypted" claim; no teacher figures until a pilot has run. | Review of slides and docs. | DEMO-SCRIPT already carries the caveats. | BR-10, BR-09 | Met in docs |

## 8. Data requirements

### 8.1 Main entities (names only)

Created by migrations in `src/database/migrations/`:

| Migration | Tables |
|---|---|
| 001 init | `users`, `courses`, `students`, `marks`, `attendance`, `clos`, `cos`, `pos`, `co_clo_map`, `co_po_map`, `schedule`, `lesson_log`, `tasks`, `vault_items`, `email_rules`, `vip_senders`, `api_keys`, `sessions`, `settings`, `faculty_profile`, `behavioral_memory`, `faculty_rules_memory`, `memory_log`, `ai_reflections` |
| 002 cortex | `activity_log`, `ai_thoughts`, `cortex_state` |
| 003 identity | `ai_identity`, `ai_knowledge` |
| 004 DIU portal | `diu_marks` |
| 005 CLO knowledge | `clo_knowledge_base` |
| 006 KB vectors | adds `root_verb` and `vector_blob` columns to `clo_knowledge_base` |
| 007 assessment columns | `assessment_columns`, `assessment_marks` |
| 008 Bloom's analyses | `blooms_analyses` |
| 009 email memory | `email_memory`, `email_memory_fts` (full-text index over people fields only) |

Tables count about 40 on a migrated real profile (34 before migration 009).

### 8.2 Encryption of sensitive fields

| Data | Protection | Notes |
|---|---|---|
| Student name, student ID, enrollment number | AES-256-GCM, HKDF subkey of the per-install master key | Master key in Windows Credential Manager; recovery file wrapped by a passphrase; key travels in exports |
| Vault content and vault files | AES-256-GCM, separate HKDF subkey | Files stored as random `.bin`; titles and types are plain; no password in a title |
| Email memory subject, snippet, body | AES-256-GCM, separate subkey | Opt-in; addresses, display names, dates, labels, category and attachment names are plaintext |
| PIN | PBKDF2-SHA256, 310,000 iterations, per-user salt | Never reversible |
| API keys and the Gmail token | OS keychain (keytar) | Portable mode uses an AES-encrypted file |
| Marks values, course, CLO/CO/PO data, schedule, lesson log, settings | **Not encrypted** (plain SQLite) | Whole-file encryption blocked by BUG-002 |
| Backups and exports | Contain the same ciphertext fields; the plain tables remain plain | Keep exports on trusted storage |

### 8.3 Retention

- No automatic purge of academic data; the teacher deletes courses, students, vault items and analyses.
- Email memory: opt-in, deletable and exportable at any time; nothing is written when it is off.
- Email logs and error logs hold no email content or student identifiers.
- DASH keeps its own local store (learned names, macros, history, recall index); its retention rules (`retention.js`, `retention` of chats and tasks) were not audited for this document (to confirm).
- Plaintext copies of the real database made before encryption exist in two scratch folders; Shad is to archive them encrypted and delete the originals (STATUS). No student data is committed to git.

## 9. External interfaces

| Interface | Direction and purpose | Data sent | Notes |
|---|---|---|---|
| Ollama (`http://localhost:11434`) | Local model: chat, Bloom's hybrid, intent classification, weak-CLO explanation, student-email drafting; pull of the vision model | Prompts, including student data where policy requires local | Not redacted (stays on the machine). Models: `qwen2.5:3b-instruct` (default), `gemma4:e2b` (optional), `qwen3-vl:4b-instruct` (vision, asked once). Started on demand, stopped at quit if DASH started it |
| Claude (my login) | Optional cloud model through the locked-down `claude` CLI pool | Redacted prompts; DASH screenshots when Claude is the screen model | Needs a signed-in CLI; DASH's own calls bypass pii-guard (10.2) |
| Claude API, OpenAI GPT-4o, Google Gemini, OpenRouter | Optional cloud models, keys in keytar | Redacted prompts only | Out-of-date model ids (B10) |
| OpenAI Whisper API | Chat-window mic transcription | Raw audio (cannot be redacted) | Optional; needs a key |
| Local speech engines (Parakeet via sherpa-onnx, local whisper server) | DASH voice and dictation | Audio stays on the laptop | One-time model download |
| Gmail API (OAuth2) | List, read, attachments, send a reply, alerts | Message ids, queries, reply text; the classifier sends sender and first line to Claude | Scopes `gmail.readonly`, `gmail.send`; local callback port 3000 during sign-in; poll every 2 min |
| Windows OS | Notifications (reminders, pre-class), clipboard read/write, global keyboard state (Ctrl+Alt chord, Ctrl+Win), window focus, UI Automation control list, Windows OCR, file system | Local only | Via the `hands.ps1` and `probe.ps1` sidecars; clipboard reads are asked first and password-like text is held back; some elevated apps ignore DASH's keys unless DASH runs as administrator |
| Credential Manager (keytar) | Secrets and the master key | Local only | |
| Portal webviews | DIU Teacher Portal (`teacherportal.diu.edu.bd`) and BLC (`elearn.daffodilvarsity.edu.bd`) | The user's own browsing | No mic, camera, clipboard read or location for remote pages. The `src/modules/portal` folder is empty; no connector exists |
| Document conversion | `bin/converter.exe` (MarkItDown, dev only), pdf-parse, mammoth, Windows OCR, tesseract.js | Local files | |
| Local embeddings | all-MiniLM-L6-v2 via `@xenova/transformers` | Local text | Pre-seeded for offline use |

## 10. Known issues and open items

### 10.1 Open bugs and `todo` tests (confirmed bugs, each has a failing-by-design test)

| ID | Where | Issue | Source |
|---|---|---|---|
| BUG-A1 | Security | PIN lockout is kept in memory and forgotten on restart | `tests/unit/security.test.js` |
| BUG-A2 | Security | A numeric PIN bypasses the length check and crashes | `tests/unit/security.test.js` |
| BUG-B9 | Chat | "switch to local AI" by chat is refused (handler knows only claude/gpt4o/gemini) | `tests/unit/module-router.test.js` |
| BUG-MR1 | Router | AI JSON wrapped in prose is rejected (brittle `JSON.parse`) | `tests/unit/module-router.test.js` |
| BUG-MR2 | Router | "open BLC" still answers that the portal module is coming in Sprint 3 | `tests/unit/module-router.test.js` |
| BUG-B12 | Email | Abandoned Gmail sign-in keeps port 3000 bound; retry fails until restart | `tests/unit/cortex-email.test.js` |
| BUG-C1 | Cortex | An AI answer of SILENT is not throttled, so the AI is re-asked every tick | `tests/unit/cortex-email.test.js` |
| BUG-SY1 | Syllabus Doctor | Valid COs shorter than 25 characters are silently dropped | `tests/unit/blooms.test.js` |
| HARDEN-1 | Syllabus/Bloom's | Null input throws (unreachable from the UI today) | `tests/unit/blooms.test.js` |
| HARDEN-2 | Portal | `diu:saveMarks` accepts an incomplete payload and zeroes the other marks (no IPC validation) | `tests/integration/ipc.test.js` |

That is 10 `todo` tests, matching ROADMAP's "10 todo".

### 10.2 Other open items and decisions waiting for Shad

| Item | Detail | Affects |
|---|---|---|
| BUG-002 | SQLCipher whole-file encryption blocked on Windows; field-level encryption only | FR-SEC-04, BR-02 |
| BUG-EM5 / OAuth mode | Gmail sign-in expired; if the Google OAuth app is in "Testing", the token expires every 7 days. Publish the app or reconnect on the morning of the demo. Sending needs a reconnect that grants `gmail.send` | FR-EML-01, FR-EML-09 |
| BUG-SY2 | Syllabus Doctor marks a CO aligned when no week covers it | FR-BLM-08 |
| Bloom's accuracy | 67.7% exact on 257 real questions (answer key by Claude, one non-blind rater); target 90%. Next: a second rater (about 50 questions), rule work on the misses, then a LoRA fine-tune of qwen | FR-BLM-03, BR-01 |
| Real KB clean-up | Run `scripts/kb-cleanup-import.js` on the real DB (975 to 289 records) once Shad approves | FR-BLM-07 |
| Course outlines | CLO statements and CLO to PLO maps per course are needed for the CLO/PLO check | FR-BLM-06 |
| Privacy exception: DASH's own Claude calls | `src/dash2/src/ai.js` skips pii-guard; four DASH files are exempted by name from the cloud-call test (`ask-error.js`, `llm.js`, `stt.js`, `src/ai.js`) | NFR-08, FR-AI-01 |
| Privacy exception: Hands | Screenshots and page text go to Claude without redaction (Shad: his call later) | FR-DASH-05, NFR-08 |
| Privacy exception: email classifier | `classifyBatch` sends sender and first line of each mail to Claude. Proposal: sort student-looking mail by rules only | FR-EML-02, NFR-08 |
| Privacy exception: chat mic | Audio goes to OpenAI Whisper unredacted | FR-LAB-02 |
| Email memory | Sender and recipient addresses are plaintext and may contain student IDs. Recommended decision: keep them readable (Shad has said addresses stay readable) | FR-EML-13 |
| Student-word check | `isStudentDataText` (words such as "marks", "result") still forces many chat requests to the local model; with Ollama off, a code template is used | FR-AI-04 |
| Weak-CLO explanation to Claude | Today it stays local (17 s on dev). Question: send course aggregates only (no names or IDs) to Claude for the demo, behind pii-guard | FR-OBE-06 |
| 8 GB laptop speed | The model load (1.5-3 min) and the explanation (42-119 s) are the cost. Plan: load the model in the background at start, shorter explanation output, tell the teacher what is happening | NFR-01, NFR-06, NFR-13 |
| Live verification | Gmail reply and send, filters, search, focus, file and vault commands, bring-to-front, Ctrl+Alt fix, status dot, vault clip, dictation no-duplicate, mic and name pronunciation are all waiting for the live test with Shad | Section 12 |
| `keys.text` retype | Other callers still retype after an unconfirmed paste (make `noRetype` the default? product decision) | FR-DASH-03 |
| Mic-start race | A known race in `renderer.js startMic` | FR-DASH-02 |
| DASH texts | About 20 DASH error and help texts still say "Claude Code" instead of "Claude (my login)" | FR-DASH-11 |
| Old model ids | `claude-sonnet-4-20250514`, `gemini-1.5-pro` (B10) | FR-AI-02 |
| Dependencies | `npm audit` findings (S10); OAuth `state` parameter missing (S8); fixed PBKDF2 salt for portable config (S9); root `.env` with a Google client secret (S11) | FR-SEC |
| `emailbridge-main/` | Untouched this sprint; its Supabase functions and secrets have not been audited | Scope |
| Shad's unfinished message | His earlier message ended with "and ..."; the next session is to ask what he wanted to add | Planning |
| Teacher trial | None has happened; no real teacher has used FacultyMind | BR-10 |

### 10.3 Discrepancies between docs and code (the code wins)

| # | Document says | Code and recent records say |
|---|---|---|
| 1 | CLAUDE.md and the brief: default local model is `gemma4:e2b` | `main.js` defaults the Ollama model to `qwen2.5:3b-instruct`; ROADMAP decisions of 2026-11-25, 11-28 and 12-06 keep qwen as the 8 GB default; gemma is selectable |
| 2 | CLAUDE.md: the default AI is local Ollama | `model-router.js` starts with the active provider `claude-login` (Shad, 2026-11-25 and 2026-12-07: "work with Claude for now"); local AI is enabled and is used for student-data tasks and the explanation |
| 3 | CLAUDE.md and `labs.test.js`: Email, Vault, Cortex, portals are Labs and hidden | `app.js` (2026-12-07): Email, Vault and both portals are always shown; the Labs switch gates only Cortex and the background assistant |
| 4 | ADR-002 and ARCHITECTURE.md: SQLCipher encrypts the database file | Plain SQLite with field-level AES-256-GCM (BUG-002 open) |
| 5 | SECURITY.md: Gmail scope read-only, no `gmail.send`, no stored bodies; PIN hashed with bcrypt | Scopes are `gmail.readonly` and `gmail.send`; email memory can store encrypted bodies (off by default); the PIN uses PBKDF2-SHA256 |
| 6 | ARCHITECTURE.md: "No localhost HTTP server. No open ports" | The Gmail sign-in binds local port 3000 while it runs; Ollama and local whisper servers are on localhost |
| 7 | ADR-005: press-to-record Whisper in the cloud | DASH voice uses local engines (Parakeet); the chat mic still uses cloud Whisper and needs a key |
| 8 | ADR-009: Electron BrowserView for portals | The code uses `<webview>` elements |
| 9 | STATUS.md: "20 intents" | The module router table has 33 handlers |
| 10 | STATUS.md section 3 still lists B2, B3, B4, B8 as broken | The Day-3 line in the same file says they were fixed; the B-table rows were not updated. B4 (ShadSync only ICE301) is treated as fixed here (to confirm) |
| 11 | STATUS.md and ARCHITECTURE: `shadsync-reports.js` exists | There is no such file; the BAETE PDF is built in the renderer (`shadsync.js`) and rendered in main (`shadsync:export-pdf`) |
| 12 | Brief: DASH keys work about 25 s after launch | Not found in code; the only 25 s timers found are unrelated (recall warm-up, pending repair). To confirm |
| 13 | Identity block: "Student names and IDs never leave this laptop" | True for FacultyMind's own AI path; DASH's own Claude calls and Hands screenshots are not redacted (10.2). The wording should be qualified in anything shown to judges |
| 14 | DEMO-SCRIPT: 401 tests | ROADMAP: 970 tests plus 215 in `src/dash2/test` |
| 15 | DEMO-SCRIPT: the demo runs on qwen2.5:3b offline | True for the hero flow; the explanation on an 8 GB laptop with apps open took 42.5 s and total with model load 107.8 s |
| 16 | Pitch: the AI runs locally | While Claude (my login) is the provider, Bloom's and lesson plans use Claude (without student data) and the explanation still uses the local model |

## 11. Traceability matrix (BR to FR)

| BR | Business requirement | Functional requirements |
|---|---|---|
| BR-01 | OBE / BAETE accreditation in minutes | FR-OBE-01, FR-OBE-02, FR-OBE-03, FR-OBE-04, FR-OBE-05, FR-OBE-06, FR-OBE-07, FR-OBE-08, FR-OBE-09, FR-OBE-10, FR-BLM-01, FR-BLM-02, FR-BLM-03, FR-BLM-05, FR-BLM-06, FR-BLM-07, FR-BLM-08, FR-BLM-09, FR-RPT-01, FR-RPT-02, FR-RPT-03, FR-RPT-04, FR-AI-05 |
| BR-02 | Student data privacy | FR-OBE-03, FR-OBE-06, FR-OBE-09, FR-BLM-04, FR-RPT-05, FR-EML-04, FR-EML-10, FR-EML-13, FR-EML-14, FR-VLT-01, FR-VLT-02, FR-AI-01, FR-AI-03, FR-AI-04, FR-SEC-01, FR-SEC-03, FR-SEC-04, FR-SEC-05, FR-SEC-08, FR-SET-06 |
| BR-03 | Offline on an 8 GB laptop | FR-OBE-10, FR-BLM-01, FR-BLM-03, FR-BLM-04, FR-DASH-02, FR-DASH-13, FR-DASH-14, FR-AI-02, FR-AI-09, FR-SET-01, FR-SET-03, FR-SET-04, FR-SET-07 |
| BR-04 | DASH hands-free assistant | FR-OBE-08, FR-RPT-04, FR-DASH-01, FR-DASH-02, FR-DASH-03, FR-DASH-04, FR-DASH-05, FR-DASH-06, FR-DASH-07, FR-DASH-08, FR-DASH-09, FR-DASH-10, FR-DASH-11, FR-DASH-12, FR-DASH-13, FR-DASH-15, FR-DASH-16, FR-DASH-17, FR-EML-08, FR-VLT-06, FR-FILE-01, FR-FILE-04, FR-SCH-04, FR-SCH-05, FR-SCH-06, FR-PRT-05, FR-AI-05, FR-AI-06, FR-AI-07, FR-AI-10, FR-AI-11, FR-SET-08, FR-LAB-02 |
| BR-05 | Email workload | FR-EML-01, FR-EML-02, FR-EML-03, FR-EML-04, FR-EML-05, FR-EML-06, FR-EML-07, FR-EML-08, FR-EML-09, FR-EML-10, FR-EML-11, FR-EML-12, FR-EML-13, FR-FILE-05, FR-SET-06 |
| BR-06 | Vault and files | FR-DASH-08, FR-DASH-10, FR-EML-05, FR-EML-11, FR-VLT-01, FR-VLT-02, FR-VLT-03, FR-VLT-04, FR-VLT-05, FR-VLT-06, FR-VLT-07, FR-FILE-01, FR-FILE-02, FR-FILE-03, FR-FILE-05, FR-SEC-09, FR-SET-05 |
| BR-07 | Schedule and lesson tracking | FR-OBE-07, FR-SCH-01, FR-SCH-02, FR-SCH-03, FR-SCH-04, FR-SCH-05, FR-SCH-06 |
| BR-08 | Portal access | FR-PRT-01, FR-PRT-02, FR-PRT-03, FR-PRT-04, FR-PRT-05 |
| BR-09 | Enterprise-ready, responsible AI | FR-OBE-06, FR-BLM-10, FR-DASH-06, FR-DASH-14, FR-DASH-15, FR-EML-03, FR-EML-07, FR-EML-09, FR-FILE-04, FR-PRT-02, FR-AI-01, FR-AI-02, FR-AI-03, FR-AI-08, FR-AI-12, FR-SEC-01, FR-SEC-02, FR-SEC-03, FR-SEC-04, FR-SEC-05, FR-SEC-06, FR-SEC-07, FR-SEC-09, FR-SEC-10, FR-SET-01, FR-SET-02, FR-SET-03, FR-SET-04, FR-SET-05, FR-LAB-01 |
| BR-10 | Validation and commercialisation | FR-OBE-11, FR-BLM-10, FR-RPT-01, FR-DASH-11 |

Every BR has at least one FR. BR-10 (validation and commercialisation) is served mainly by the pilot plan in 12.2, the honest-claims rule (NFR-20) and the branding and evaluation functions above; the product has no usage-analytics or pilot-metrics feature, and none is invented here. NFR traces: BR-01: NFR-01, NFR-02, NFR-10; BR-02: NFR-08; BR-03: NFR-01, NFR-03, NFR-05, NFR-06, NFR-07, NFR-10, NFR-13, NFR-18; BR-04: NFR-04, NFR-05, NFR-15; BR-09: NFR-09, NFR-11, NFR-12, NFR-14, NFR-16, NFR-17, NFR-20; BR-10: NFR-12, NFR-16, NFR-18, NFR-19, NFR-20.

FR counts by module: OBE 11, BLM 10, RPT 5, DASH 17, EML 14, VLT 7, FILE 5, SCH 6, PRT 5, AI 12, SEC 10, SET 8, LAB 2. Total 112 FRs, 20 NFRs.


## 12. Acceptance and test plan

### 12.1 Dec 12 demo (internal acceptance; code freeze Dec 12, MVP show Dec 13)

Pre-conditions: the installer (or `npm run dev`) on the demo laptop; Ollama running with `qwen2.5:3b-instruct`; demo files `ICE301_Midterm_Question_Paper.pdf` and `ICE301_Midterm_Marks.xlsx` on the Desktop; Gmail reconnected with the send scope on the morning of the demo; the model warmed by opening Bloom's once. Follow [DEMO-SCRIPT.md](./DEMO-SCRIPT.md).

| # | Scenario | Steps | Pass criteria | FRs |
|---|---|---|---|---|
| A1 | Hero flow offline | Wi-Fi off; drop the paper in Bloom's; open ShadSync; import the marks sheet; confirm CLOs; read attainment and explanation; export the BAETE PDF | Each step completes; the PDF opens and contains the explanation and the ShadSync footer; machine time under 60 s (warm) | FR-OBE-01 to 04, 06, 10; FR-BLM-01 to 03; FR-RPT-01; NFR-01, NFR-07 |
| A2 | Fallbacks | Stop Ollama, repeat A1 from the paper | Bloom's finishes from rules in under 1 s; the explanation is code-written; no crash | FR-BLM-03, FR-OBE-06; NFR-10 |
| A3 | Privacy proof | With a cloud provider selected, ask for something that names a student; then add a student with Ollama stopped | The cloud request carries placeholders only; the student task is refused rather than sent | FR-AI-03, FR-AI-04; NFR-08 |
| A4 | PIN and lock | Wrong PIN three times; wait for the lockout; idle past the session timeout | Lockout and IPC refusal behave as specified | FR-SEC-01, 02 |
| A5 | Voice | Hold Ctrl+Alt: "show the weak CLOs for `<course>`", "what are my reminders", "open the vault" | Each runs in FacultyMind and the window comes to the front | FR-DASH-01, 09 |
| A6 | Dictation | Ctrl+Win in a chat box: speak two lines with "comma" and "new line" | Each line appears once, with punctuation | FR-DASH-03 |
| A7 | Email | After reconnect: "only student mails today"; "find the email from `<sender>`"; "open it"; "reply to it"; edit by voice; "send" to the teacher's own address | Filter banner appears; the right email opens; draft shows three buttons; send works only while a draft is pending; the message arrives | FR-EML-06 to 10 |
| A8 | Attachment and files | "save the attachment to Documents/Lab"; "create `<x>.txt` in Documents"; undo | Cards show full paths; files appear after Yes; undo removes the file | FR-EML-11, FR-FILE-02 |
| A9 | Vault | Copy a link; "save this link in the vault"; "find `<word>`"; delete by chat | Item saved, found, deleted only after confirm | FR-VLT-03 to 06 |
| A10 | Schedule | "remind me in 2 minutes to `<task>`"; wait | Notification and DASH message fire once; Snooze and Done work | FR-SCH-04 |
| A11 | Apps and windows | "open Chrome and search `<query>`"; "bring up Chrome"; "copy this link" | Browser opens and is in front; the URL (not page text) is on the clipboard | FR-DASH-05, 07, 08 |
| A12 | Portals | Open Quick Portal; Back, Forward, Reload; open the DIU Portal stand-in screens | All buttons act; stub sections are marked | FR-PRT-01, 03 |
| A13 | Button sweep | Click every nav item, tab, button and dropdown, light and dark theme | No dead control; no "undefined" or placeholder text | NFR-12 |
| A14 | Automated suite | `npm test` and `src/dash2/test` | 0 fail; todo count equals the list in 10.1 | NFR-16 |
| A15 | Clean-PC install | Install the signed installer on a PC that never had FacultyMind; first launch; hero flow offline | Database opens; offline assets seeded; PIN set; flow runs | FR-SET-01; NFR-18, NFR-19 |
| A16 | 8 GB laptop | `npm run laptop-check:full` with Chrome and Word open, qwen first after a reboot | Record flow time, time with load, free RAM, paging; compare with 50.6 s / 107.8 s | NFR-01, NFR-06 |

Exit criteria for Dec 12: A1, A2, A3, A5, A6, A13 and A14 pass; A7 to A11 pass or each failure is logged and the corresponding statement in the slides is removed or qualified.

### 12.2 Faculty pilot (validation, BR-10)

The pilot has not started. Proposed design (to be agreed with Shad):

| Item | Plan |
|---|---|
| Participants | A small group of DIU faculty (for example 3 to 5) from one department with an accreditation cycle due |
| Data | The teacher's own question paper and marks sheet on their own laptop; no data leaves the laptop; Shad does not copy student data |
| Tasks | T1 map a past paper's questions to Bloom's and CLOs; T2 import the CIA marks sheet; T3 read the CLO/CO/PO attainment and the explanation; T4 export the BAETE PDF; T5 (optional) email reply, vault and reminders by voice |
| Metrics | Time per task with FacultyMind against the teacher's usual method (self-reported baseline); Bloom's level agreement (teacher labels against engine, exact and within one level); share of CLO suggestions accepted unchanged; number of corrections per paper; explanation usefulness (1 to 5) and factual errors found (target 0); crashes or dead buttons; willingness to use it for the next accreditation cycle; whether the 8 GB laptop run stays under the time target |
| Success thresholds (proposed, not yet agreed) | Hero flow completed by each teacher without help; Bloom's agreement at or above the engine's measured level with the teacher's labels reported honestly; 0 student identifiers in any cloud request (log review); median time saved reported with the baseline method |
| Evidence to keep | Anonymised task timings and survey answers; the labelled questions (to improve the 67.7% accuracy); never student data |
| Output | Real figures for the validation slide and the commercial case (per-department licence, accreditation season) |

### 12.3 Regression gates (each session)

`npm test` and `src/dash2/test` green with the known todo list unchanged; `npm run eval` before changes to Bloom's, marks import or attainment (QUALITY.md targets); `npm run bench` before and after performance work; migrations touching real data run on a copy and shown to Shad first.
