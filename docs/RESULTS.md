# FacultyMind: all measured results

Collected on 23 December 2026 from the project records, for the International AI Builders Congress (26 December 2026).
No number was invented. "About" means the source itself gives an approximate value.

**How to read the tables**

- **n** = how many items were tested. A small n means a less certain number.
- **Machines.** Do not compare numbers from different machines.
  - **DEV PC** = development PC: AMD Ryzen 5 5600, 32 GB RAM, RX 580 graphics card, Windows 11.
  - **8 GB laptop** = test laptop with 7.75 GB RAM.
- **RC1** = the current version (1.0.0-rc1, 22 December 2026).
- **Synthetic** = made-up test data, written by the project itself. Real papers are harder.
- "Not recorded" = the source does not say it.
- All years are 2026.

## Top 8 numbers to show

| # | Number | What it means | n | Date | Machine | Say this with it | Source |
|---|---|---|---|---|---|---|---|
| 1 | **100%** | Attainment maths is the same as the hand-computed answer (within 0.1%) | 63 checks | 22 Dec | DEV PC | 8 test cases | `eval/REPORT.md` |
| 2 | **100%** | Every cell of a marks sheet is imported correctly | 858 cells | 22 Dec | DEV PC | 6 synthetic sheets | `eval/REPORT.md` |
| 3 | **99.2%** | Questions are split correctly from a question paper | 126 questions | 22 Dec | DEV PC | Synthetic papers, not phone photos | `eval/REPORT.md` |
| 4 | **50.6 s** (107.8 s with model load) | Main flow on a small laptop: question paper → Bloom's → marks import → attainment → AI explanation | 1 run | 6 Dec | 8 GB laptop | Computer time only. No clicks and no PDF export. Before RC1 | `ROADMAP.md` |
| 5 | **99.1%** | Commands sent to the right feature (English, typing mistakes, Banglish) | 328 commands | 11 Nov | not recorded | Commands and rules have the same author. Not re-run on RC1 | `eval/REPORT.md` |
| 6 | **57.2% → 67.7%** | Exact Bloom's level on real past DIU questions, before and after the November fixes | 257 questions | 28 Nov | not recorded | Answer key made by AI, not blind. The fixes were tuned on these same questions. Target is 90%, not reached | `STATUS.md` (BL9), `docs/DEMO-SCRIPT.md` |
| 7 | **0/6 → 6/6** | AI explanation gives advice about the exact weak topic, before and after the fix | 6 papers | 27 Nov | not recorded | Small test. All 6 also passed the number check | `ROADMAP.md`, `eval/model-compare/explain-topics_qwen2.5_3b-instruct.json` |
| 8 | **1093 of 1094 pass** | Automatic software tests (0 failed, 1 skipped), plus 247 of 247 assistant (DASH) tests | 1094 + 247 | 22 Dec | DEV PC | RC1 code | `docs/RELEASE-NOTES.md` |

## Fresh runs on 23 Dec (development PC)

Machine: development PC (Ryzen 5 5600, 32 GB, RX 580; model fully on the GPU). **Not the competition laptop.** Source: `npm run laptop-check:full` (5 runs, qwen2.5:3b) and `bench/results/2026-12-22T19-53-34-999Z.json` (run 01:53 on 23 Dec local time).

**Hero flow, 5 of 5 passed (under 60 s).** No clicks; PDF export adds about 0.5 s in the app. Bloom's levels C1-C5 came from rules; the explanation was written by the local model.

| Run | After warm-up | With model load |
|---|---|---|
| 1 | 12.4 s | 13.9 s |
| 2 | 9.1 s | 10.6 s |
| 3 | 9.1 s | 9.5 s |
| 4 | 9.0 s | 9.4 s |
| 5 | 9.1 s | 9.5 s |

**Compared with the first benchmark (29 Oct, same PC)**

| Measure | 29 Oct | 23 Dec |
|---|---|---|
| Normal launch to window (median of 3) | 1.29 s | 1.25 s |
| Dense 1-page PDF, installed-app path | 2.33 s (OCR) | 0.01 s (text layer, one run) |
| Intent for a simple command, warm | 2.45 s (model) | under 0.01 s (rules, not a faster model) |
| First launch on an empty profile | 6.1 s | 23.7 s (one run) |
| Chat reply, about 120 tokens | 10.3 s | 19.4 s (one run) |
| App memory after launch | about 1,300 MB | about 1,470 MB |

The last three are worse. They are single runs or include newer features; the cause was not checked.

## 1. Speed

### 1.1 Main flow (question paper to result)

Target: under 60 seconds. The local AI model is qwen2.5:3b unless the row says something else.

| Number | What was measured | n | Date | Machine | Notes | Source |
|---|---|---|---|---|---|---|
| **50.6 s** | Flow with the model already loaded: Bloom's 8.1 s, explanation 42.5 s | 1 run | 6 Dec | 8 GB laptop | Chrome and Word were open. Script run: no clicks, no PDF export | `ROADMAP.md`, `eval/tools/laptop-check-full.js` |
| **107.8 s** | The same run, with model load (57.1 s) | 1 run | 6 Dec | 8 GB laptop | Over the 60 s target | `ROADMAP.md` |
| about 18 s | Full flow in the app: Bloom's 8.4 s, import 0.2 s, explanation 9.1 s, PDF 0.2 s | 1 run | 27 Nov | DEV PC | Demo files, test profile | `ROADMAP.md` |
| about 30 s | Full flow in the app: Bloom's 11.1 s, import 0.25 s, explanation 18 s, PDF 0.5 s | 1 run | 27 Nov | DEV PC | Copy of a real teacher profile. Repeated later the same day, see next row | `ROADMAP.md` |
| about 28 s | Full flow in the app: Bloom's 14.1 s, import 0.25 s, explanation 13 s, PDF 0.5 s | 1 run | 27 Nov (night) | DEV PC | Copy of a real teacher profile, after a bug fix | `ROADMAP.md` |
| 1.0 s / 0.26 s / 17 s / 0.5 s | Paper upload / import / explanation / PDF, with Claude (cloud) for Bloom's | 1 run | 7 Dec | DEV PC | The explanation still used the local model | `ROADMAP.md` |
| under 8 s / about 15 s / 17 s / 2 s | Bloom's / import with clicks / explanation / PDF, Wi-Fi off | 2 runs | 11 Dec | Presentation laptop (RAM not recorded) | Run 2: every step under 5 s. Both runs passed. It is not recorded which AI gave each time | `docs/ROADMAP-DEC26.md` |
| 122.6 s (model load 170.5 s) | Flow on the laptop, older run | 1 run | 28 Nov | 8 GB laptop | **Old.** Ran after another large model. Replaced by the 6 Dec run | `ROADMAP.md` |

### 1.2 Single steps

| Number | What was measured | n | Date | Machine | Notes | Source |
|---|---|---|---|---|---|---|
| 0.24 ms | Attainment calculation for 35 students (middle value) | 200 runs | 29 Oct | DEV PC | First benchmark, before the fixes | `BENCHMARKS.md` |
| 0.25 s | Marks sheet import | 1 run | 27 Nov | DEV PC | 35 students, 5 questions | `ROADMAP.md`, `docs/DEMO-SCRIPT.md` |
| 0.2 to 1.6 s | BAETE PDF export | not recorded | not recorded | not recorded | 0.2 s and 0.5 s are the 27 Nov runs | `docs/FRD.md` |
| 0.33 s | Bloom's by rules only, when the AI model is off | 1 run | 27 Nov | DEV PC | Shows the app still works without AI | `ROADMAP.md` |
| 3.5 s | Bloom's on pasted text, with Claude (cloud) | 1 run | 7 Dec | DEV PC | 5 CLOs and 5 questions (`docs/FRD.md`) | `ROADMAP.md` |
| 11.4 s | Bloom's on a 10-question paper, model already loaded (21.5 s with load) | average of 2 runs | 25 Nov | 8 GB laptop | **Old.** Before the 28 Nov change that sends fewer questions to the AI | `LAPTOP-RESULTS-2026-11-25.txt` |
| 0.13 ms | CLO mapper, 6 questions, no knowledge base | 50 runs | 29 Oct | DEV PC | First benchmark | `BENCHMARKS.md` |
| 8.4 ms | CLO mapper, 6 questions, with knowledge base (975 rows) | 20 runs | 29 Oct | DEV PC | First benchmark | `BENCHMARKS.md` |
| 64.7 ms | CLO mapper, 50 questions, with knowledge base | 5 runs | 29 Oct | DEV PC | First benchmark | `BENCHMARKS.md` |
| 3.3 ms | CLO mapper, 200 questions, no knowledge base | 5 runs | 29 Oct | DEV PC | First benchmark | `BENCHMARKS.md` |
| 0.39 ms | Syllabus check, 3 course outcomes × 15 weeks (rules only) | 50 runs | 29 Oct | DEV PC | First benchmark | `BENCHMARKS.md` |
| 2.5 ms | Text embedding for one question (used for search) | 20 runs | 29 Oct | DEV PC | First benchmark | `BENCHMARKS.md` |
| 38 ms | PIN check | 10 runs | 29 Oct | DEV PC | 310,000 security rounds | `BENCHMARKS.md` |
| 87 s | From sending an email to the alert in the app | 1 email | 7 Dec | not recorded | The app looks for new mail every 2 minutes | `ROADMAP.md` |

**Reading a document (first benchmark, 29 Oct, DEV PC, `BENCHMARKS.md`)**

| Document | Old converter (2 runs each) | Direct reading |
|---|---|---|
| 1-page PDF | 16.1 s | not measured |
| Dense 1-page PDF | 19.2 s | 218 ms (n not recorded) |
| Word file, 33,000 characters | 17.3 s | 137 ms (1 run) |

### 1.3 Opening the app and the database

| Number | What was measured | n | Date | Machine | Notes | Source |
|---|---|---|---|---|---|---|
| 1.29 s | Normal start, until the window shows | 3 runs | 29 Oct | DEV PC | First benchmark, not RC1 | `BENCHMARKS.md` |
| 6.1 s | Very first start (creates the database) | 1 run | 29 Oct | DEV PC | First benchmark, not RC1 | `BENCHMARKS.md` |
| 2,871 ms | Create the database with demo data | 3 runs | 29 Oct | DEV PC | Part of the very first start | `BENCHMARKS.md` |
| 3.8 ms | Open the database again | 10 runs | 29 Oct | DEV PC | Every normal start | `BENCHMARKS.md` |

### 1.4 Local AI speed

| Number | What was measured | n | Date | Machine | Notes | Source |
|---|---|---|---|---|---|---|
| 2.45 s | Understand one command, model already loaded | 5 runs | 29 Oct | DEV PC | **Old path.** Since 11 Nov, rules answer most commands first (section 3) | `BENCHMARKS.md` |
| 9.9 s | Understand one command, with model load | 1 run | 29 Oct | DEV PC | First benchmark | `BENCHMARKS.md` |
| 10.3 s | Chat answer of about 120 tokens | 1 run | 29 Oct | DEV PC | First benchmark | `BENCHMARKS.md` |
| 1.47 s | One Bloom's question, qwen2.5:3b (middle value) | 257 questions in the test | 28 Nov | not recorded | Short prompt, as in the app | `ROADMAP.md` |

## 2. Accuracy

| Number | What was measured | n | Date | Target | Notes | Source |
|---|---|---|---|---|---|---|
| **100%** | Attainment maths against hand-computed answers | 63 checks | 22 Dec | 100%, reached | 8 cases | `eval/REPORT.md` |
| **100%** | Marks import, cell by cell | 858 cells | 22 Dec | 100%, reached | 6 synthetic sheets, .xls and .xlsx | `eval/REPORT.md` |
| **99.2%** | Question splitting (125 of 126), no extra questions | 126 questions | 22 Dec | 98%, reached | Synthetic papers | `eval/REPORT.md` |
| **99.1%** | Command routing, rules + local model (325 of 328) | 328 commands | 11 Nov | 90%, reached | Clean 163/163, typing mistakes 79/81, Banglish 83/84. Same author wrote commands and rules | `eval/REPORT.md` |
| **67.7%** | Bloom's level, exact, real past DIU questions | 257 questions | 28 Nov | 90%, **not reached** | AI-made answer key, one rater, not blind. The engine was tuned on these questions, so expect lower on new papers | `docs/DEMO-SCRIPT.md`, `STATUS.md` |
| 79.8% | Bloom's level, exact or one level away, same real questions | 257 questions | 28 Nov | no target | Same warnings as the row above | `docs/DEMO-SCRIPT.md` |
| **85.4%** | Bloom's level, exact (35 of 41), synthetic test set, rules | 41 questions | 22 Dec | 90%, **not reached** | Same author wrote the questions and the rules | `eval/REPORT.md` |
| 90.2% | Bloom's level, exact or one level away, synthetic test set | 41 questions | 22 Dec | no target | Do not show this as "90% accuracy" | `eval/REPORT.md` |
| 20 of 21 / 15 of 20 | Bloom's correct when the app says high / medium confidence | 41 questions | 22 Dec | no target | Synthetic | `eval/REPORT.md` |
| 4 of 4 | Verbs that cannot be measured are refused | 4 items | 22 Dec | no target | Synthetic, very small test | `eval/REPORT.md` |
| **8 of 8** | AI explanation: every number exists in the data (qwen2.5:3b) | 8 scenarios | 11 Nov; again 27 Nov | 100%, reached | Small test | `eval/MODEL-COMPARISON.md`, `ROADMAP.md` |
| 6 of 6 | AI explanation names the right weakest question | 6 papers | 27 Nov | no target | Small test | `ROADMAP.md` |
| 50 of 50 / 19 of 20 | Fresh commands: right feature / right details (gemma4:e2b) | 50 commands | 11 Nov | no target | Not the present default model | `STATUS.md` |

The 22 Dec rows ran after the RC1 code was built. Only documents changed in between.

## 3. Before and after

| What | Before | After | n | Date | Machine | Source |
|---|---|---|---|---|---|---|
| Bloom's level on real questions (warnings in section 2) | 57.2% | **67.7%** | 257 questions | 28 Nov | not recorded | `STATUS.md` (BL9) |
| Bloom's levels already saved in the old question bank, against the same AI-made key | 37.7% right (old saved levels) | not changed; unchecked records no longer decide a level | 257 scored of 289 questions (exact n for this figure not recorded) | 28 Nov | not recorded | `ROADMAP.md` |
| Explanation gives topic-specific advice | 0 of 6 | **6 of 6** | 6 papers | 27 Nov | not recorded | `ROADMAP.md` |
| Explanation names the right weakest question | 5 of 6 | **6 of 6** | 6 papers | 27 Nov | not recorded | `ROADMAP.md` |
| Command routing: AI model alone → rules + AI | 81.4% | **99.1%** | 328 commands | 11 Nov | not recorded | `eval/REPORT.md` |
| Time to understand a command: AI model alone → rules + AI (middle value) | 2,441 ms | **0 ms** (rounded) | 328 commands | 11 Nov | not recorded | `eval/REPORT.md` |
| Reading a PDF paper: old converter → direct text reading | 17 to 20 s | milliseconds; 141 of 141 questions the same | 141 questions | 27 Nov | not recorded | `ROADMAP.md` |
| OCR on phone photos, question splitting score (F1) | 40.7 | **54.7** | 49 photos | 11 Nov | not recorded | `eval/OCR-BAKEOFF.md` |
| OCR time for one photo | 2.67 s | **0.68 s** | 49 photos | 11 Nov | not recorded | `eval/OCR-BAKEOFF.md` |
| Assistant (DASH) processor use when idle | 4.2% of one core | **about 1.8%** | 1 measurement | 8 Dec | not recorded | `ROADMAP.md` |
| Known bugs waiting with a test | 36 | **0** | all tests | 29 Oct → 22 Dec | DEV PC | `STATUS.md`, `docs/RELEASE-NOTES.md` |

**Rules and AI together (11 Nov, 328 commands, `eval/REPORT.md`)**

| Number | What it means |
|---|---|
| 96.3% (316 of 328) | Rules choose the feature |
| 100% (316 of 316) | Rules were right when they chose |
| 78.0% (256 of 328) | Answered at once, with no AI call. In the other cases the AI still fills in details or decides |

**Rules against AI for Bloom's level, medium-confidence questions, qwen2.5:3b (`ROADMAP.md`, 28 Nov)**

| Question set | Rules right | AI right | n |
|---|---|---|---|
| Synthetic | 15 | 17 | 20 |
| Real | **94** | 76 | 140 |

Because of the real questions, the app keeps the rules for medium-confidence questions.

## 4. Comparison of local AI models

### 4.1 Commands and explanations (11 Nov, DEV PC)

Source: `eval/MODEL-COMPARISON.md`. All rows use the AI model alone, without the rules.

| What | n | qwen2.5:3b (default now) | gemma4:e2b | qwen3.5:4b | phi4-mini |
|---|---|---|---|---|---|
| Command routing | 328 | 82.0% | **93.6%** | **93.6%** | 76.5% |
| Details taken from a command | 50 | 60% | 96% | **100%** | 82% |
| Explanations that passed all checks | 8 | **8 of 8** | **8 of 8** | 5 of 8 | **8 of 8** |
| Time for one command (middle value) | 328 | **2.4 s** | 2.5 s | 10.4 s | 2.9 s |
| Time for one explanation (middle value) | 8 | 7.2 s | **5.1 s** | 8.7 s | 5.4 s |
| Memory when loaded | 1 | **about 2.1 GB** | about 4.6 GB | about 3.0 GB | not measured |

Correct commands by type (same test):

| Type | n | qwen2.5:3b | gemma4:e2b | qwen3.5:4b | phi4-mini |
|---|---|---|---|---|---|
| Clean English | 163 | 147 | **158** | 157 | 136 |
| Typing mistakes | 81 | 65 | **77** | 74 | 65 |
| Banglish | 84 | 57 | 72 | **76** | 50 |

Notes:

- For qwen2.5:3b alone, two separate runs gave 81.4% (`eval/REPORT.md`) and 82.0% (this table).
- This source says "CPU only", but `BENCHMARKS.md` says qwen ran on the graphics card of the same PC. The records disagree, so use these times only as DEV PC times.

**Why qwen2.5:3b is the default:** it needs less memory, so it fits an 8 GB laptop better. gemma4:e2b can be chosen in Settings for 16 GB computers.

### 4.2 Bloom's level on real questions (28 Nov, machine not recorded)

n = 257 questions, same AI-made key and same warnings as section 2. Source: `ROADMAP.md`.

| What | qwen2.5:3b | gemma4:e2b |
|---|---|---|
| AI answers only low-confidence and flagged questions (as in the app) | 68.1% | 70.0% |
| AI also answers medium-confidence questions | 60.7% | 70.4% |
| Time for one question (middle value) | 1.47 s | 1.36 s |
| Answers that could not be read | 8 | 1 |

The app figure to quote is 67.7%. The 68.1% comes from this separate comparison run.

### 4.3 On the 8 GB laptop

Chrome and Word were open in the November 28 and December 6 runs. One run each.

| Model | Date | Order | Model load | Flow | Lowest free memory | Average paging | Source |
|---|---|---|---|---|---|---|---|
| qwen2.5:3b | 6 Dec | first, after restart | 57.1 s | **50.6 s** | 0.09 GB | 4,607 per second | `ROADMAP.md` |
| gemma4:e2b | 6 Dec | second | not recorded | 19 s, **not a fair time** (ran after qwen) | 0.01 GB | 31,063 per second | `ROADMAP.md` |
| gemma4:e2b | 28 Nov | first | 91.7 s | 54.8 s | 0.00 GB | 13,337 per second | `ROADMAP.md` |
| qwen2.5:3b | 28 Nov | second | 170.5 s | 122.6 s, **not a fair time** (ran after gemma) | not recorded | 3,185 per second | `ROADMAP.md` |

Paging means Windows moves memory to the disk because RAM is full. Lower is better.

**Older check, Bloom's step only, 10-question paper (25 Nov, `LAPTOP-RESULTS-2026-11-25.txt`).** This is before the 28 Nov change that sends fewer questions to the AI.

| Model | With model load (1 run) | Model already loaded (average of 2 runs) | Free memory at start | Free memory after |
|---|---|---|---|---|
| gemma4:e2b | 19.9 s | 11.3 s | 4.76 GB | 0.90 GB |
| qwen2.5:3b | 21.5 s | 11.4 s | 2.87 GB | 3.09 GB |

The two models did not start with the same free memory, so the memory numbers are not a fully fair comparison.

## 5. OCR (reading phone photos of exam papers)

11 Nov, machine not recorded, offline, no graphics card used. 50 real photos, 49 scored. Source: `eval/OCR-BAKEOFF.md`.
The scores are F1 scores (0 to 100, higher is better). F1 is not the same as "percent correct".

### 5.1 In the app

| Setup | Splitting score, 49 photos | Splitting score, 20-photo part | Time for one photo |
|---|---|---|---|
| Before (Tesseract) | 40.7 | 46.5 | 2.67 s |
| **Now (Windows OCR first)** | **54.7** | 65.7 | **0.68 s** |

### 5.2 Engines compared (first round, before the splitting code was improved)

| Engine | Label score (F1) | CLO/Bloom tags found (recall, %) | Splitting score (F1) | Time for one photo (about) |
|---|---|---|---|---|
| PaddleOCR v6 small | **72.7** | 77.8 | **47.3** | 2.2 s |
| PaddleOCR v6 medium | 70.0 | 78.9 | 44.0 | 7.3 s |
| Windows OCR, rows rebuilt | 69.1 | 45.8 | 41.9 | 0.35 s |
| PaddleOCR v6 small, page flattened | 67.4 | 56.9 | 33.5 | 1.7 s |
| Tesseract | 64.7 | 62.8 | 33.0 | 2.7 s |
| Tesseract with picture clean-up | 63.9 | 63.9 | 31.3 | 4.1 s |
| PaddleOCR v4 | 55.7 | **93.6** | 24.1 | 2.8 s |
| Windows OCR, raw | 39.7 | 45.8 | 14.1 | **0.28 s** |

### 5.3 After the splitting code was improved

| Engine | n | Before | After |
|---|---|---|---|
| PaddleOCR v6 small | 49 photos | 47.3 | 56.7 |
| Windows OCR, rows rebuilt | 49 photos | 41.9 | 52.6 |
| PaddleOCR v6 medium | 49 photos | 44.0 | 50.5 |
| Tesseract | 49 photos | 33.0 | 40.7 |
| Mix of Windows OCR and PaddleOCR v4 (not in the app) | 20 photos | 49.3 | 64.5 |

**Reading CLO/Bloom tags, 20 photos (test only, not in the app):** adding PaddleOCR v4 to Windows OCR raised the tags found from 44.9% to **91.3%**.

Notes:

- In the first round, the best engine reached a label score of 90 or more on only 18 of 49 photos. Photos are still a weak point.
- The source says splitting is scored on the 44 photos that start with a numbered question, but its tables say 49 photos.

## 6. Testing and reliability

### 6.1 Current version (RC1, 22 Dec, DEV PC)

| Number | What it measures | Source |
|---|---|---|
| **1094 tests: 1093 pass, 0 fail, 1 skipped** | Main automatic tests, run twice | `docs/RELEASE-NOTES.md`, `STATUS.md` |
| **247 of 247 pass** | Assistant (DASH) tests | `docs/RELEASE-NOTES.md` |
| 27 of 27 pass | Tests that names and IDs are removed before cloud AI calls. This covers FacultyMind's own AI path, not the DASH cloud calls | `STATUS.md`, `docs/KNOWN-LIMITATIONS.md` |
| 0 | Known bugs still waiting inside the test suite. Other open bugs are in `docs/KNOWN-LIMITATIONS.md` | `docs/RELEASE-NOTES.md` |
| 14 warnings (10 high) | Security warnings in outside packages. No safe fix yet | `STATUS.md` |

### 6.2 How the tests grew

These counts come from different versions and sometimes different PCs. "Waiting" = known bug with a test, not yet fixed.

| Date | Main tests | Result | Assistant tests | Source |
|---|---|---|---|---|
| 29 Oct | 103 | 66 pass, 36 waiting, 1 skipped | none yet | `STATUS.md` |
| 11 Nov | 324 | 0 fail, 14 waiting | none yet | `STATUS.md` |
| 27 Nov | 388 | 0 fail, 14 waiting | none yet | `STATUS.md` |
| 7 Dec | 409 | 0 fail, 14 waiting | none yet | `STATUS.md` |
| 8 Dec | 698 | 0 fail, 10 waiting | not recorded | `docs/UPGRADE-REPORT-NOV-DEC-2026.md` |
| 9 Dec | 970 | 0 fail, 10 waiting | 215 | `ROADMAP.md` |
| 11 Dec | 974 | 963 pass, 0 fail, 1 skipped, 10 waiting | 234 | `docs/UPGRADE-REPORT-NOV-DEC-2026.md` |
| **22 Dec** | **1094** | **1093 pass, 0 fail, 1 skipped, 0 waiting** | **247** | `docs/RELEASE-NOTES.md` |

### 6.3 Other checks

| Number | What it measures | Date | Notes | Source |
|---|---|---|---|---|
| 21,792 | Different wordings of the demo commands, all pass | 11 Dec | Made by a program. The rules were fixed until all passed, so this is **not** an accuracy score | `ROADMAP.md`, `STATUS.md` |
| 2 of 2 | Full rehearsals passed with Wi-Fi off, on the presentation laptop | 11 Dec | Before RC1 | `docs/UPGRADE-REPORT-NOV-DEC-2026.md` |
| 114 of 114 | Classes that are the same when the routine is read from PDF and from Excel | 11 Dec | One real department routine | `STATUS.md` |
| 12 | Bugs recorded as fixed after every screen was clicked | 7 Dec | Only some were checked again later | `docs/UPGRADE-REPORT-NOV-DEC-2026.md` |
| 2,000 questions | Largest paper tried without a crash; each bad-input test took under 5 s | 29 Oct | First audit | `STATUS.md` |
| 105 of 105 and 3 of 3 | Saved student values and vault values found encrypted | 29 Oct | Marks are **not** encrypted | `docs/FRD.md`, `STATUS.md` |

## 7. Memory and size

| Number | What it measures | n | Date | Machine | Notes | Source |
|---|---|---|---|---|---|---|
| about 1.3 GB | App memory, 10 s after a normal start | 3 runs | 29 Oct | DEV PC | First benchmark, not RC1 | `BENCHMARKS.md` |
| 1,090 MB | App memory after the very first start | 1 run | 29 Oct | DEV PC | First benchmark, not RC1 | `BENCHMARKS.md` |
| 2.01 GiB | qwen2.5:3b when loaded | 1 | 29 Oct | DEV PC | Extra to the app memory. "About 2.1 GB" in other files | `BENCHMARKS.md` |
| about 4.6 GB | gemma4:e2b when loaded | 1 | 11 Nov | DEV PC | Too much for an 8 GB laptop | `eval/MODEL-COMPARISON.md` |
| 0.98 GB → 0.09 GB | Free memory at the start → lowest during the main flow | 1 run | 6 Dec | 8 GB laptop | Chrome and Word open. Memory was almost full | `ROADMAP.md` |
| about 250 MB | One Claude helper process | not recorded | not recorded | not recorded | Only when Claude is used | `docs/FRD.md` |
| 361,746,254 bytes (about 345 MB) | Installer file, RC1 | 1 file | 22 Dec | DEV PC | AI model is installed separately | `docs/RELEASE-NOTES.md` |
| 685 MB | Old document converter, now **not** in the installer | 1 file | 22 Dec | DEV PC | The app reads Word and PDF files without it | `docs/RELEASE-NOTES.md` |

## Do not claim

| Do not say | Why | Say this |
|---|---|---|
| "95.1% Bloom's accuracy" | Old number (21 Nov) with another model (gemma4:e2b), 41 synthetic questions. Replaced by the 27 Nov run: 85.4% | "67.7% on 257 real questions, 85.4% on a synthetic test" |
| "90% Bloom's accuracy" or "99% Bloom's accuracy" | 90% is the target. 99.0% is on the questions used to tune the rules | "The target is 90%. We are not there yet" |
| "67.7%" with no explanation | The answer key was made by AI, was not blind, and the engine was tuned on the same questions | Always give the warning with the number |
| "Teachers save X hours" or "X times faster" | Time by hand was never measured | "The flow took 50.6 s on an 8 GB laptop, with the model loaded" |
| "Always under 60 seconds" | With model load it was 107.8 s | Give both numbers |
| "19 seconds on the laptop" | gemma ran second, after qwen, and memory was full | Use 50.6 s |
| "18 seconds on a laptop" | That was the DEV PC | Name the machine |
| "96% of commands need no AI" | Rules choose the feature in 96.3%, but only 78.0% used no AI call | "78% are answered with no AI call" |
| "21,792 commands, 100% accurate" | It is a software test, not an accuracy test | "Tested with 21,792 wordings" |
| "Reads phone photos with 64% accuracy" | 64.5 and 65.7 are F1 scores on only 20 photos | "Splitting score 54.7 on 49 photos, up from 40.7" |
| "Student data never leaves the laptop" for every feature | Some DASH cloud features do not remove names and IDs yet | "The whole accreditation flow runs offline" |
| "All data is encrypted" | Names, IDs and vault items are. Marks are not | "Student names and IDs are encrypted" |
| "Used by teachers" | No teacher has used it yet | "Teacher pilot is the next step" |

## Not measured yet

- **Time to do the same work by hand.** So "takes days, done in minutes" is a pitch line, not a measured result.
- **Teacher pilot.** No teacher has used FacultyMind. There is no user score and no time saved.
- **Bloom's level against teacher labels.** No teacher-labelled, blind test set exists.
- **Question → CLO mapping** against a teacher's own map.
- **Syllabus Doctor** accuracy. One known bug: it can say a course outcome is covered when no week covers it.
- **Question splitting on real PDF or Word papers.** The 99.2% is on synthetic papers.
- **RC1 on the 8 GB laptop or the competition laptop.** The laptop numbers are from before RC1.
- **RC1 on a clean PC.** The installer was not yet tested on a new computer.
- **Voice accuracy.** No score for each spoken command is recorded.
- **Long use.** No test of several hours is recorded.
