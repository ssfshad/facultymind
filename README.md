# FacultyMind

**Accreditation work that takes days, done in minutes. Student data never leaves the laptop.**

FacultyMind is an offline-first Windows desktop app that automates Outcome-Based Education (OBE) paperwork for university teachers preparing for BAETE accreditation in Bangladesh. Its OBE engine is called **ShadSync**.

Built for the **International AI Builders Congress 2026** (CloudCamp Bangladesh, co-organised by Daffodil International University) by team **X Dimension**.

## The problem

Every semester, for every course, teachers must tag each exam question with a Course Learning Outcome (CLO) and a Bloom's taxonomy level, compute CLO → CO → PO attainment from student marks, and write gap reports. It is done by hand in Excel. It is slow, error-prone, and the data (student marks, unreleased exam papers) cannot safely be pasted into online AI tools.

## What FacultyMind does

```
question paper + marks sheet
   → Bloom's level per question (rules first, local AI for unclear cases)
   → question → CLO mapping
   → CLO / CO / PO attainment (ShadSync, deterministic math)
   → weak outcomes flagged, AI explains why and what to change
   → accreditation-ready PDF report
```

- **Bloom's Engine** — reads PDF/DOCX/photographed papers (MarkItDown, pdf-parse, mammoth, Tesseract OCR), splits questions and tags Bloom's levels with a verb-rule engine; only low-confidence questions go to the local LLM.
- **ShadSync** — imports DIU CIA marks sheets (.xls/.xlsx) and computes CLO, CO and PO attainment.
- **Syllabus Doctor** — checks whether the weekly plan covers each course outcome.
- **DASH** — the assistant, by chat or by voice (English and Banglish). Hold Ctrl+Alt to give a command, Ctrl+Win to dictate into any app. It runs FacultyMind, opens apps and the browser, and asks before anything that matters. Speech is recognised on the PC (whisper.cpp, NVIDIA Parakeet).
- **Email** — Gmail inbox sorted by category and priority; new-mail alerts in chat; search, filters ("hide the ads"), replies and new emails drafted by DASH and sent only after the teacher approves.
- **Schedule** — import the department class routine (PDF, Excel or CSV), type your initial, get your week; class reminders as Windows notifications, set by voice or chat; 12- or 24-hour time.
- **Vault** — files, passwords, notes and links encrypted on the laptop (AES-256-GCM), PIN-locked. Search finds the words inside saved files (PDF, Word, slides, spreadsheets, scanned pictures); passwords are never sent to any AI.

## Videos & design

- Pitch video and demo walkthrough: see the competition submission
- UI design: 7 screens including the animated DASH brain
- Demo kit (poster, features slide, animated showreel, pitch and demo script): [`demo-kit/`](demo-kit/)

## AI, locally

| Part | How |
|---|---|
| Local LLM | Ollama · **Qwen2.5 3B Instruct** on 8 GB laptops, **Gemma 4 E2B** on larger machines (chosen by a bake-off on our own eval set) |
| Speech to text | whisper.cpp and NVIDIA Parakeet, on the PC |
| Embeddings | all-MiniLM-L6-v2, run locally via `@xenova/transformers` |
| Rules first | Bloom's verb engine and an intent rule fast-path answer most requests with no model call |
| Cloud (optional) | Claude (your own login) / Gemini / GPT-4o / OpenRouter, chosen in Settings. FacultyMind's calls pass a PII redactor that fails closed |

## Privacy and security

- Student names and IDs encrypted with AES-256-GCM; per-install key in the OS keychain with HKDF subkeys and a passphrase recovery file.
- Student-data tasks run only on the local model; cloud calls are redacted or blocked.
- PIN lock enforced in the main process; sandboxed renderer; no raw API keys in the UI.
- Real student data is never committed or used in tests — the repo uses a synthetic demo course.
- Email is sent and items are deleted only after the teacher approves.
- Known gap, being fixed: some DASH features (screen help, email sorting on a cloud model) can send screen or email text to the chosen cloud model without the name-and-ID filter. The accreditation flow does not use them and runs on the local model.

## Measured quality

From `npm test` and `npm run eval` (frozen 70/30 dev/test split, see [`eval/REPORT.md`](eval/REPORT.md) and [`eval/MODEL-COMPARISON.md`](eval/MODEL-COMPARISON.md)):

| Component | Result |
|---|---|
| ShadSync attainment math | 100% vs hand-computed references |
| Marks-sheet import | 100% cell-exact (858 cells) |
| Question extraction (synthetic papers) | 99.2% |
| Command routing (held-out, 328 commands incl. Banglish and typos) | 99.1% |
| Demo voice commands through the real routing | 21,792 generated wordings |
| Weak-CLO explanation fact-check | 8 / 8 scenarios |
| Bloom's level, 257 real past DIU questions | 67.7% exact, 79.8% within one level (target 90%) |
| Automated tests | over 1,000 (`npm test`), plus the DASH suite |
| Full flow on an 8 GB laptop, local model | 50.6 s |

The Bloom's figure uses a key that was not labelled blind; teacher-labelled questions are being collected for an honest score. Known gaps and open bugs are tracked openly in [`STATUS.md`](STATUS.md) and [`ROADMAP.md`](ROADMAP.md).

## Run it

Requirements: Windows 10/11, Node.js 20+, [Ollama](https://ollama.com).

```bash
ollama pull gemma4:e2b        # or qwen2.5:3b-instruct on 8 GB machines
npm install
npm run dev                   # launch the app
npm test                      # automated tests
npm run eval                  # accuracy evaluation
```

The first launch creates a local database seeded with a synthetic demo course (ICE301, fictional students).

## Tech stack

Electron · Node.js · better-sqlite3 · Ollama · @xenova/transformers · whisper.cpp · sherpa-onnx (Parakeet) · Tesseract.js · pdf-parse · mammoth · SheetJS · MarkItDown · PDFKit · Fuse.js · keytar · Gmail API

## Project docs

- [`STATUS.md`](STATUS.md) — audit, current state, bug list
- [`ROADMAP.md`](ROADMAP.md) — sprint plan and next steps
- [`QUALITY.md`](QUALITY.md) — accuracy targets (definition of done)
- [`docs/UPGRADE-REPORT-NOV-DEC-2026.md`](docs/UPGRADE-REPORT-NOV-DEC-2026.md) — what changed from November to 12 December, before and after
- [`docs/BRD.md`](docs/BRD.md) and [`docs/FRD.md`](docs/FRD.md) — business and functional requirements
- [`docs/ROADMAP-DEC26.md`](docs/ROADMAP-DEC26.md) — the plan to Congress Day
- [`.claude/CLAUDE.md`](.claude/CLAUDE.md) — product direction and working rules

## Author

Sk Shihan Fardin (Shad) — team X Dimension, Daffodil International University.
