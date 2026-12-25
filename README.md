<div align="center">

# FacultyMind

**Accreditation work that takes days, done in minutes. Student data stays on the laptop.**

An offline-first Windows desktop app that does the Outcome-Based Education (OBE) paperwork for
BAETE accreditation, with a built-in voice assistant, **DASH**, for the rest of a teacher's day.

Built for the **International AI Builders Congress 2026** (CloudCamp Bangladesh, co-organised by
Daffodil International University) · team **X Dimension**

![FacultyMind: what it can do](demo-kit/features-slide.png)

</div>

---

<!-- progress:start -->
## Progress on this branch (`fable/dec25`)

> A work log, kept while the production work is going on. It comes out of the README before a release.
> Timeline with one entry per milestone: [issue #8](https://github.com/ssfshad/facultymind/issues/8).
> The plan, the decisions taken and the live checks for the second PC: [docs/PRODUCTION-PLAN.md](docs/PRODUCTION-PLAN.md).
> The congress build `v1.0.0-rc1` is not changed by anything here.

**Last updated: 25 Dec 2026, 21:53 (Dhaka). State: finished for tonight; ready to be tested on the second PC.**

| Stage | State |
|---|---|
| 1. DASH as an agent: files, documents, the web, PC controls, other programs, FacultyMind itself; "I cannot" leads to **Teach me** | Done. In the real app: **22 of 22 asks right, median 2.9 s** ([docs/DASH-BENCH.md](docs/DASH-BENCH.md)). |
| 2. DASH privacy: student guard on every cloud call, records never read out, fast answer when offline | Done. |
| 3. Bloom's question-paper engine and Syllabus Doctor engine, with their screens and exports | Done. Question extraction 126 of 126 on held-out papers; Syllabus gaps 88% precision, 94% recall (target 90%, not met yet). |
| 4. The hero flow with the demo files gives the rehearsed numbers, pinned by a test, and was driven by the screen in the real app | Done: about 10 s from choosing the paper to the attainment screen, no page errors. "Export the BAETE report for ICE301" typed into the app's own chat now exports it (seen in the real app). |
| 5. Claude first, local as backup, for the Bloom's questions the rules are unsure of; typed chat answers at once with no internet | Done. Held-out questions: rules alone 17 of 23, with Claude 23 of 23, measured with the one request per paper the app sends. Off for one start with `FM_BLOOMS_CLOUD_PASS=0`. |
| 6. Email (sync, connection, decoding, drafting, sending, rules, headers) | Done. Sign-in returns to the same address as the rehearsed build, so the Google client that works there works here. Tested with a fake Gmail only: **not yet run against a real account.** |
| 7. Chat privacy; safe start-up, shutdown and database recovery | Done. |
| 8. Every other menu and every button, crawled in the real app | Done: 133 controls, 0 faults on the final code. |
| 9. Cloud and local AI measured side by side (`npm run compare`, [docs/AI-COMPARISON.md](docs/AI-COMPARISON.md)) | Claude half measured. **The local half needs a PC with Ollama.** |
| 10. Dark-first redesign, three passes | Done. Nothing the screens write uses an emoji as an icon any more; the floating DASH panel was opened and looked at in both themes. Left: five button labels on email cards in the chat. |

**Checked state of the branch:** every pushed commit passed the full suites in a clean checkout
(`npm test`: 1655 tests, 0 failed, 1 skipped; DASH suite: 381 tests, 0 failed; code head `458375d`).

**Not verified anywhere, plainly:** email against a real Gmail account; anything on the demo laptop; everything
that needs the local model (the office PC has none); an installer built from this branch. Below target: Bloom's
level by rules alone 85.4% and Syllabus gaps 88.2% precision (target 90% for both).

**For the second PC:** `git fetch && git checkout fable/dec25 && npm ci && npm test`, then the numbered list at the end of
[docs/PRODUCTION-PLAN.md](docs/PRODUCTION-PLAN.md) (17 checks). The first four are commands; the rest takes about twenty-five minutes by hand.
<!-- progress:end -->

---

## Contents

- [The problem](#the-problem)
- [What FacultyMind does](#what-facultymind-does)
- [The hero flow, step by step](#the-hero-flow-step-by-step)
- [DASH, the built-in assistant](#dash-the-built-in-assistant)
- [AI, run locally](#ai-run-locally)
- [Privacy and security](#privacy-and-security)
- [Measured quality](#measured-quality)
- [Set it up](#set-it-up)
- [Use it](#use-it)
- [Tests, evaluation and benchmarks](#tests-evaluation-and-benchmarks)
- [Build the installer](#build-the-installer)
- [Project structure](#project-structure)
- [Status and known limits](#status-and-known-limits)
- [Documents](#documents)
- [Author and licence](#author-and-licence)

---

## The problem

Engineering and ICT departments in Bangladesh must follow OBE to earn and keep BAETE accreditation.
Every semester, for every course, a teacher has to:

1. tag each exam question with a Bloom's taxonomy level (C1–C6),
2. map each question to a Course Learning Outcome (CLO),
3. work out CLO → CO → PO attainment from every student's marks,
4. explain which outcomes are weak, why, and what will change,
5. put it all into a report for the accreditation file.

It is done by hand in Word and Excel, takes days, and differs from teacher to teacher. Online AI tools
are a poor fit: campus internet is unreliable, paid APIs are too costly at department scale, and student
marks and unreleased exam papers should not be pasted into someone else's server. University PCs are
also modest machines.

## What FacultyMind does

| Module | What it does |
|---|---|
| **Bloom's Engine** | Reads a question paper (PDF, Word or a phone photo), splits it into questions and tags each with a Bloom's level and a short reason. Rules handle the clear cases instantly; only unclear questions go to the local AI. A knowledge base of teacher-verified past questions teaches it each department's conventions. |
| **ShadSync** (the OBE engine) | Imports DIU CIA marks sheets (.xls / .xlsx) with a dry-run preview, joins them to the analysed paper, and computes CLO, CO and PO attainment against the target with plain, checkable maths. Exports a BAETE-style attainment report as PDF. |
| **Syllabus Doctor** | Checks whether the weekly course plan actually covers every course outcome. |
| **DASH** | The assistant, by chat or voice in English and Banglish: runs FacultyMind, email, schedule and vault, dictates into any app, and operates the PC on request. [More below.](#dash-the-built-in-assistant) |
| **Email** | Gmail inbox sorted by category and priority; new-mail alerts in chat; search, filters ("hide the ads"); replies and new emails drafted by DASH and **sent only after you approve**. |
| **Schedule** | Import the department class routine (PDF, Excel or CSV), type your initial, get your week. Class reminders as Windows notifications (Done / Snooze), set by voice or chat. 12- or 24-hour time. |
| **Vault** | Files, links, notes and passwords encrypted on the laptop, PIN-locked. Search finds the **words inside** saved files (PDF, Word, PowerPoint, Excel, scanned pictures). Passwords are never sent to any AI. |
| **Quick Portal** | DIU Portal and BLC inside the app. |

## The hero flow, step by step

```
question paper + marks sheet
   → Bloom's level per question          (Bloom's Engine: rules first, local AI for unclear cases)
   → question → CLO map                  (Bloom's Engine, teacher confirms)
   → CLO / CO / PO attainment            (ShadSync, deterministic maths)
   → gaps: CLOs below target             (ShadSync, decided by code)
   → why each weak CLO is weak, and what to change   (local AI, every number fact-checked)
   → BAETE-ready PDF report              (ShadSync)
```

The weak CLOs are chosen by code, not by the model. The model only writes the explanation, inside a JSON
schema built for that course (one entry per weak CLO), and a fact-checker rejects any number that is not in
the teacher's data before it is shown.

Target: **under 60 seconds end to end, offline, on an 8 GB laptop.** Measured: 50.6 s on an 8 GB laptop with
the local model (107.8 s including model load); two full rehearsals with Wi-Fi off on the presentation laptop passed.

## DASH, the built-in assistant

| How | What |
|---|---|
| **Hold Ctrl+Alt**, speak, let go | A voice command: "what's my schedule today", "remind me at 3 pm to submit the marks", "did any new email come", "reply to the last email", "save the video link in the vault", "open the browser and search …" |
| **Hold Ctrl+Win**, speak, let go | Dictation into whatever app has focus (spoken punctuation, no fillers) |
| Type in the chat | The same commands, plus questions about your courses ("which CLO is weakest in ICE301?") |

- Commands go through a **rule fast-path first** (on the test commands, rules choose the intent for 96.3%, and 78.0% need no model call), then the local model.
  The demo commands were tested in **21,792 generated wordings** through the real routing.
- **Hands**: for PC tasks DASH reads the screen, decides, **asks before anything that matters**, acts, and checks the screen again.
- Speech is recognised **on the PC** (whisper.cpp, NVIDIA Parakeet). A 24-line voice calibration adapts it to the speaker.

## AI, run locally

| Part | How |
|---|---|
| Local LLM | [Ollama](https://ollama.com) · **qwen2.5:3b-instruct** (about 2 GB loaded) on 8 GB laptops · **gemma4:e2b** (about 4.6 GB) selectable for 16 GB machines. Chosen by a bake-off on our own eval set (qwen2.5:3b, qwen3.5:4b, phi4-mini, gemma4:e2b): [`eval/MODEL-COMPARISON.md`](eval/MODEL-COMPARISON.md) |
| Structured output | Ollama JSON-schema output built per request, so a small model cannot loop, skip items or add extra ones |
| Embeddings | all-MiniLM-L6-v2 on the PC (`@xenova/transformers`, ONNX), for hybrid search over the question knowledge base (action-verb keyword gate + cosine similarity, Fuse.js fallback) |
| Speech to text | whisper.cpp and NVIDIA Parakeet (sherpa-onnx), on the PC |
| Documents | MarkItDown (optional converter) → pdf-parse / mammoth → Windows OCR / Tesseract.js |
| Cloud (optional) | Chosen in Settings: **Claude (my login)** through the signed-in `claude` command-line tool (no API key), Claude API, GPT-4o, Gemini, OpenRouter. All go through one router, [`src/modules/ai/model-router.js`](src/modules/ai/model-router.js) |

Student-data tasks and the weak-CLO explanation always run on the local model (or are refused).

## Privacy and security

- **Student names and IDs are encrypted per field** with AES-256-GCM; the per-install key lives in Windows
  Credential Manager (keytar), with HKDF subkeys and a passphrase recovery file.
- **FacultyMind's cloud path removes names and IDs** before any call ([`pii-guard.js`](src/modules/security/pii-guard.js))
  and **fails closed**: if the filter fails, nothing is sent.
- **PIN lock** enforced in the main process; the lockout survives a restart. Sandboxed renderer, a Content Security
  Policy that blocks inline scripts, DevTools closed in installed builds.
- **Vault** items and file blobs are encrypted; the text read from files for search is stored encrypted too.
- **Human in the loop**: every Bloom's tag and mapping can be corrected; email is sent and items deleted only after approval.
- **No real student data in the repo.** Tests, benchmarks and the demo use a synthetic course (ICE301, fictional students).

**Known gaps, stated plainly:**
- Some DASH features (screen help, email sorting on a cloud model, the chat-screen microphone) can send screen,
  email or audio content to the chosen cloud provider **without** the name-and-ID filter. The hero flow does not
  use them, and with Wi-Fi off they do not run. Closing this is planned work.
- The database file as a whole is not encrypted (SQLCipher is blocked on Windows, BUG-002); student identifiers
  and vault items are, marks are not.

## Measured quality

From `npm run eval` (frozen 70/30 dev/test split) and the test suites. Details: [`eval/REPORT.md`](eval/REPORT.md),
[`BENCHMARKS.md`](BENCHMARKS.md).

| What | Result |
|---|---|
| ShadSync attainment maths | **100%** (63 hand-computed checks) |
| Marks-sheet import | **100% cell-exact** (858 cells) |
| Question extraction (synthetic papers) | **99.2%** (126 questions) |
| Command routing (held-out, incl. Banglish and typos) | **99.1%** (328 commands) |
| Weak-CLO explanation fact-check | **8 / 8** scenarios |
| Bloom's level, 257 real past DIU questions | **67.7%** exact, 79.8% within one level — **below the 90% target** |
| Bloom's level, synthetic test set | 85.4% |
| Full hero flow, 8 GB laptop, local model | **50.6 s** (107.8 s including model load) |
| Automated tests | **over 1,000** in `npm test`, plus about 250 in the DASH suite |

The Bloom's key was not labelled blind; teacher-labelled questions are being collected for an honest figure.
Question → CLO mapping and Syllabus Doctor have no figure yet against a teacher's own map.

## Set it up

### Requirements

| | |
|---|---|
| OS | Windows 10 or 11 (64-bit). macOS builds are possible but not the focus. |
| RAM | 8 GB minimum (with qwen2.5:3b-instruct); 16 GB for gemma4:e2b |
| Software | [Node.js](https://nodejs.org) 20 or 22, npm 10, [Git](https://git-scm.com), [Ollama](https://ollama.com) |
| Optional | Python 3 with `markitdown` (better document conversion), a Google account (Email), the `claude` CLI signed in (the "Claude (my login)" provider) |

### 1. Get the code and install

```bash
git clone https://github.com/ssfshad/facultymind.git
cd facultymind
npm install
```

`npm install` also fetches Electron and the native modules (better-sqlite3, keytar, onnxruntime).

### 2. Get the local AI model

```bash
ollama pull qwen2.5:3b-instruct      # 8 GB laptops (default)
ollama pull gemma4:e2b               # optional, 16 GB machines
ollama list                          # check it is there
```

FacultyMind starts the Ollama service when it needs it and stops it when the app quits. The embedding model
(all-MiniLM-L6-v2) downloads on the first run; after that everything works offline.

### 3. Run it

```bash
npm run dev        # development mode (DevTools enabled)
npm start          # normal mode
```

On the first launch you create a **PIN**. A local database is created in `%APPDATA%\facultymind\` and seeded
with the synthetic demo course **ICE301** (35 fictional students).

### 4. Optional extras

<details>
<summary><b>Email (Gmail)</b></summary>

1. In Google Cloud Console, create an OAuth client (Desktop app) with the Gmail API enabled. A client of the
   "Web application" type works too when `http://localhost:3000/oauth2callback` is among its authorised redirect URIs.
2. In FacultyMind, **Settings → Google OAuth credentials**: paste the Client ID and Client Secret.
3. Open **Email** and sign in with Google. Tokens are kept in Windows Credential Manager.

While the Google app is in *Testing* mode, Google expires the sign-in after 7 days; sign in again when asked.
</details>

<details>
<summary><b>Voice (DASH speech recognition)</b></summary>

The whisper.cpp binaries and model (about 96 MB) are not kept in git. `scripts/fetch-dash2-resources.js` copies
them into `resources/` from a DASH resources folder (set `DASH_RESOURCES=<folder>`). The Parakeet model
(about 490 MB) is downloaded by DASH on first use and checked by hash. Without these, typed chat still works.
</details>

<details>
<summary><b>Better document conversion (MarkItDown)</b></summary>

`python/converter.py` wraps Microsoft MarkItDown. Build it into `bin/converter.exe` (for example with
`pip install markitdown pyinstaller` and `pyinstaller --onefile python/converter.py`). Without it FacultyMind reads
Word files in-process, PDFs by their text layer, and scans with OCR.
</details>

<details>
<summary><b>Cloud providers</b></summary>

**Settings → AI model**: pick Claude (my login), Claude API, GPT-4o, Gemini or OpenRouter. API keys are stored in
Windows Credential Manager, never shown in the UI. "Claude (my login)" needs the `claude` command-line tool,
signed in. Local AI needs nothing extra.
</details>

### 5. Demo files

```bash
node scripts/make-demo-files.js                  # → Desktop\demo\
node scripts/make-demo-files.js --out C:\tmp     # → C:\tmp\
```

Creates `ICE301_Midterm_Question_Paper.pdf` (5 questions, Bloom's C1–C5) and `ICE301_Midterm_Marks.xlsx` for the
35 seeded students, with marks shaped so two CLOs come out weak. All synthetic.

## Use it

**The hero flow, by clicks** (works with Wi-Fi off):

1. **Bloom's Engine** → drop the question paper. Check the levels; correct any with one click.
2. **ShadSync** → import the marks sheet. The preview joins it to the paper and suggests a CLO per question; confirm.
3. Read the **attainment table**; weak CLOs are highlighted with the AI's explanation of why and what to change.
4. **Export BAETE Report** → PDF.

**Everyday, with DASH** (hold Ctrl+Alt and speak, or type in the chat):

- "import my routine" → Schedule → Import routine → type your initial
- "remind me 30 minutes before the Saturday class"
- "show me today's emails", "filter out the advertisement emails", "reply to the last email"
- "save this link in the vault", "find the file about normalization"
- Hold **Ctrl+Win** in any text box to dictate

The step-by-step stage script is [`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md); the short version is
[`demo-kit/DO-AND-DONT.txt`](demo-kit/DO-AND-DONT.txt).

## Tests, evaluation and benchmarks

```bash
npm test                          # all tests under Electron's Node (native modules match)
npm test -- tests/unit/vault-text.test.js    # one file
node --test src/dash2/test/       # the DASH suite
npm run eval                      # accuracy evaluation → eval/REPORT.md
npm run bench                     # speed and memory → compare with BENCHMARKS.md
npm run laptop-check:full         # the full hero flow timed on this machine
```

Tests marked `{ todo: 'BUG-…' }` document confirmed, unfixed bugs; there are none open at the moment.
Every bug gets a failing test through the real entry point before it is fixed.

## Build the installer

```bash
npm run build:win
```

Runs `scripts/prepare-offline-assets.js` (bundles the embedding model and OCR data so the installed app works
offline on first run; run the app once online first), checks the DASH voice resources, then Electron Builder
(NSIS). Output goes to `build/`. The installer is not code-signed yet, so Windows SmartScreen asks for
confirmation. The installer has not yet been tested on a clean machine.

## Project structure

```
src/
  main/            Electron main process (main.js, preload.js, DASH host and router)
  renderer/        UI: index.html, js/ (one file per screen), styles/
  modules/
    ai/            model-router.js (ALL AI calls), intent rules, module router, DASH commands
    blooms/        Bloom's Engine, CLO mapper, knowledge base, OCR, Syllabus Doctor
    shadsync/      marks importer, attainment engine, explanation + fact-checker
    email/         Gmail backend, classifier, filters, search, drafts
    schedule/      routine import, reminders
    vault/         encrypted files, text search
    security/      PIN, encryption, keychain, PII guard
  dash2/           DASH: voice, dictation, Hands (PC control), reflex router, tests
  database/        SQLite migrations, seeds (synthetic demo course), queries
  prompts/         prompt templates and JSON schemas
tests/             unit and integration tests (npm test)
eval/              accuracy evaluation, model comparison, reports
bench/             speed and memory benchmarks
demo-kit/          poster, features slide, showreel, pitch and demo script
docs/              requirements (BRD, FRD), roadmap to 26 Dec, upgrade report, handover
```

## Status and known limits

Live state, open bugs and next steps: [`STATUS.md`](STATUS.md) and [`ROADMAP.md`](ROADMAP.md) (NEXT UP).
What changed from November to 12 December: [`docs/UPGRADE-REPORT-NOV-DEC-2026.md`](docs/UPGRADE-REPORT-NOV-DEC-2026.md).

Main open items:
- Bloom's level accuracy on real questions (67.7%) is below the 90% target.
- Several features added on 9–12 December pass their automated tests but are still being checked in the running app.
- The installer has not been tested on a clean machine and is not signed.
- Chat on "Claude (my login)" does not yet fall back to the local model when the internet drops.
- No teacher outside the project has used FacultyMind yet; pilot sessions are planned before 26 December.

## Documents

| | |
|---|---|
| [`docs/BRD.md`](docs/BRD.md) · [`docs/FRD.md`](docs/FRD.md) | Business requirements (BR-01–BR-10) and functional requirements (112 FR, 20 NFR, test plan) |
| [`docs/ROADMAP-DEC26.md`](docs/ROADMAP-DEC26.md) | The plan from 13 to 26 December: exit criteria, schedule, risks, decisions |
| [`docs/UPGRADE-REPORT-NOV-DEC-2026.md`](docs/UPGRADE-REPORT-NOV-DEC-2026.md) | Before and after, area by area |
| [`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md) | Five-minute stage script and the numbers we can stand behind |
| [`QUALITY.md`](QUALITY.md) | Accuracy targets (definition of done) |
| [`.claude/CLAUDE.md`](.claude/CLAUDE.md) | Product direction and working rules |
| [`demo-kit/`](demo-kit/) | Poster, features slide, animated showreel (`showreel.html`), pitch and demo document |

<details>
<summary><b>The poster</b></summary>

![FacultyMind poster](demo-kit/poster-ipad.png)

</details>

## Author and licence

**Sk Shihan Fardin (Shad)** · team X Dimension · Department of Information and Communication Engineering,
Daffodil International University, Bangladesh.

Licensed under the terms in [`LICENSE`](LICENSE); third-party components are listed in
[`THIRD_PARTY_NOTICES`](THIRD_PARTY_NOTICES) and [`NOTICE`](NOTICE).
