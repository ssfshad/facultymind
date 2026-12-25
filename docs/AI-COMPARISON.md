# Cloud AI and local AI in FacultyMind: a measured comparison

Written 25 December 2026 for the project supervisor. Raw numbers: `eval/comparison.json`; the generated table with every
failure listed: `eval/COMPARISON.md`. To repeat or extend it: `npm run compare`.

## What FacultyMind does with AI

Most of the accreditation work is done by rules, not by a model: splitting a question paper, the attainment arithmetic,
and most Bloom's levels. A model is asked only where the rules are unsure. Two models can answer:

- **Claude**, through the teacher's own signed-in Claude account (the `claude` command-line tool). This is the default.
  Every request passes the app's privacy guard first: student names, IDs, roll numbers, phone numbers and addresses are
  replaced with placeholders before anything leaves the computer.
- **A local model** (qwen2.5:3b-instruct, run by Ollama on the same PC). It works offline. Anything built from student
  results (the weak-CLO explanation, marks, rosters) goes to the local model only, or is refused: it never goes to a cloud model.

## What was measured, and on what data

One command, `npm run compare`, sends the same items to each model with the app's own requests and scores the answers
against labels written in advance. Only the synthetic evaluation data is used; no real student, paper or course appears in it.

| Task | Items | What is scored |
|---|---|---|
| 1. Bloom's level of an exam question | the questions the rules answer with only medium or low confidence: 58 in the dev part, 23 in the test part (questions with two defensible levels left out) | the level, against the label written in advance; "rules + model" keeps the rules' answer when the model gives none, as the app does |
| 2. Syllabus Doctor reading a course profile | 28 invented course profiles (dev part), 142 course outcomes | each outcome read with the right number and wording; the week count; and the gap findings that follow |
| 3. Intent of a typed command | the 36 commands (dev part) the rules cannot place | the intent, against the label |
| 4. Plain answers | 10 short general questions | time only: when the first words arrive and when the answer is complete |
| 5. Weak-CLO explanation ("why is this CLO weak, what to change") | 8 invented class results | passes the automatic fact check; **local model only by design**, because it is built from student results |

Every cell gives the number of items, the accuracy where there is a correct answer to compare with, the median and the
90th-percentile time per item, and items per minute (items sent one after another, as the app sends them).
Following the project's evaluation rules (QUALITY.md), failures are listed only for the **dev** part of the data; the
held-out **test** part is run once and reported as counts only, so nothing is tuned on it.

## The results

Claude was measured on 25 December 2026 on the developer's office PC (Intel Core i5-1334U, 16 GB of memory), over an
ordinary internet connection: 151 calls through the app's own route, answered by `claude-opus-5-5`, with no time-outs and no failed
calls. The local column could not be measured on this PC (no Ollama); the right-hand column gives the closest earlier
local figure and its source, which is **not** a like-for-like comparison (see the table further down).

| Task | Rules alone | Rules + Claude (measured 25 Dec 2026) | Local model |
|---|---|---|---|
| Bloom's level, the questions the rules are unsure of | dev 58 of 58 (100 %); test 17 of 23 (74 %) | dev 56 of 58 (96.6 %); test **23 of 23 (100 %)**; 2.4 s per question (median), 3.8 s (p90); 22.6 questions a minute | not measured on this PC. Earlier, other PC: 17 of 20 medium-confidence test questions; 7.9 s per question |
| Syllabus Doctor reading 28 profiles (142 outcomes) | 141 of 142 outcomes right | 141 of 142 (the same miss); 3.2 s per profile (median), 6.0 s (p90); 16 profiles a minute | not measured |
| Intent of the 36 typed commands the rules cannot place | 5 of 36 (with no model the app treats them as general chat) | 34 of 34 sent; 2 commands about student records were not sent (local only); 2.5 s (median), 3.5 s (p90) | not measured. Earlier, other PC: 81.4 % of 328 test commands (model alone), 2.4 s |
| Plain answers to 10 short questions | n/a | first words after 1.6 s (median), 2.2 s (p90); whole answer 4.4 s (median), 5.6 s (p90) | not measured. Earlier, PC with a graphics card: one chat reply of about 120 tokens (198 characters) in 10.3 s |
| Weak-CLO explanation, 8 scenarios | n/a (a plain explanation written by code) | not sent to a cloud model, by design | not measured. Earlier, other PC: 8 of 8 passed the fact check, 7.2 s |

The full table, with every dev failure listed, is in `eval/COMPARISON.md`.

## What the numbers show

- **Bloom's level: Claude does better on questions the rules have not seen, and slightly worse on the ones they were
  tuned on.** On the 23 held-out test questions the rules are unsure of, the rules alone got 17 right; with Claude
  answering them, 23 were right (Claude corrected 6 and broke none). On the 58 dev questions, which the rules were tuned
  on, the rules got all 58 and Claude moved 2 away from the label (one "understand" question it called "analyse", one
  "analyse" question it called "evaluate"). Both are small samples: 23 and 58 questions.
- **What the app does today is narrower.** Since 28 November the app sends only the low-confidence questions to a model
  and keeps the rules' medium-confidence answers (decided after the local model made medium answers worse on 257 real DIU
  questions). Here that is 1 of the 23 test questions and none of the 58 dev ones; Claude got that one right. The
  improvement on the test questions comes from the medium-confidence ones, which the app does not send.
- **Speed.** One Bloom's question took 2.4 s with Claude (3.8 s for the slowest tenth), command-line start included.
  A paper with three unsure questions adds about 7 to 11 s, well inside the one-minute target for the whole flow.
- **Syllabus reading: no gain on these profiles.** Claude read the outcomes of all 28 profiles, and the result was the
  same as the rules' (141 of 142, the same miss), at about 3 s more per profile. These invented profiles are tidy; real
  ones with untidy layouts are where a model could help, and that is not measured here.
- **Typed commands: Claude places the ones the rules cannot.** All 34 sent were placed correctly; without a model the app
  treats them as general chat (5 of 36 right). The 2 about student records never left the computer.
- **Plain answers** start appearing after about 1.6 s and are complete after about 4.4 s (answers of about 800 characters).

## What the numbers do not show

- **The data favours the rules.** The questions, commands and course profiles were written by the same person who wrote
  the rules, and the rules were tuned on the dev part. On real teacher papers every column will score lower, and the gap
  between "rules alone" and "rules + a model" may be different.
- **Small samples.** Tens of items per task, not thousands. A difference of one or two items is not a real difference.
- **One machine, one network, one day.** Claude's times depend on the network and on Anthropic's servers at that moment,
  and include starting the command-line tool for every call, as in the app. Other programs (test runs) were using the
  same PC during the run.
- **No local numbers from the same run.** This PC has no Ollama, so the local column of the new table is empty. The local
  figures below come from earlier runs, on other machines and on differently chosen items; they are not a side-by-side
  measurement.
- **Plain answers are timed, not graded.** Claude and the local model write answers of different lengths, so the
  whole-answer times are not like for like.

## Local model numbers published earlier (other machines, earlier dates)

These are earlier runs of the local model, **not** part of the new measurement. They used other item selections and
other machines, so they cannot be read as a direct comparison with the Claude column.

| What | Result | Machine and date | Source |
|---|---|---|---|
| Bloom's level, medium-confidence test questions | local model 17 of 20 right, rules 15 of 20 | developer PC (the report does not name it), 27 Nov 2026 | `eval/REPORT.md` (bloom-hybrid) |
| Bloom's level, every question, model alone | test 34 of 41, dev 91 of 104 | same | `eval/REPORT.md` (bloom-hybrid) |
| Bloom's level, time per question (one question per call) | median 7.9 s (154 calls) | same | `eval/REPORT.md` (bloom-hybrid) |
| Hero-flow paper with 4 questions sent to the model | 11.4 s per run warm, 21.5 s cold (model loading) | 8 GB laptop (7.75 GB RAM, CPU only), 25 Nov 2026 | `LAPTOP-RESULTS-2026-11-25.txt` |
| Intent of a typed command, model alone, 328 test commands | 81.4 % right, median 2.4 s | developer PC, 11 Nov 2026 | `eval/REPORT.md` (intent router) |
| Intent, model alone (328) / details read from commands (50) | 82.0 % / 60 % | developer PC, CPU only, 11 Nov 2026 | `eval/MODEL-COMPARISON.md` |
| Weak-CLO explanation, 8 scenarios, automatic fact check | 8 of 8 passed, median 7.2 s | developer PC, CPU only, 11 Nov 2026 | `eval/MODEL-COMPARISON.md` |
| Memory used by the local model when loaded | about 2.1 GB | developer PC, 11 Nov 2026 | `eval/MODEL-COMPARISON.md` |
| Intent classification warm / cold; a chat reply of about 120 tokens | 2.45 s / 9.9 s; 10.3 s | developer PC with GPU, 29 Oct 2026 | `BENCHMARKS.md` |

## Still to measure on the demo laptop

1. Start Ollama with `qwen2.5:3b-instruct` installed (`ollama pull qwen2.5:3b-instruct`).
2. Run `npm run compare -- --only local` in the FacultyMind folder. It measures the same items with the local model
   and keeps the Claude numbers already stored; each cell records its own machine, date and commit.
3. `eval/COMPARISON.md` then has both columns side by side. Commit it with `eval/comparison.json`.

## What the app now does with these numbers (25 December 2026)

The owner's rule from today is "Claude is the default model, the local model is the backup". It is now wired for the
Bloom's levels:

- **The chosen provider is a cloud model and the PC is online** (asked first, so an offline PC does not wait at all):
  the questions the rules rate medium or low go to that provider in **one request**, through the model router, so the
  privacy guard removes student identifiers first. The whole pass has one time limit: 12 seconds for up to a dozen
  questions, growing with a longer paper to at most 25.
- **Otherwise, or when that request fails or runs out of time**, the app behaves exactly as before: medium answers stay
  with the rules (the local model made them worse on 257 real DIU questions), the low-confidence questions go to the local
  model when it is running, and with no local model the rules' answers stand.
- **What a model answer does.** When the model agrees with the rules, the level stays and the question is no longer marked
  for checking. When it disagrees, the model's level is shown with the rules' level beside it, and the screen asks the
  teacher to confirm. A level printed on the paper or a verified knowledge-base level always wins.
- **OpenRouter** is used only when it is the chosen provider, whatever keys are stored.

**Why.** The dev part could not decide: the rules were tuned on it and got 58 of 58, so no model could show a gain
there (Claude moved 2 of 58). The held-out test part could: rules alone 17 of 23, with Claude 23 of 23. The first version
of this page held the change back on a rule that looked at the dev part only; it was then decided on the held-out result,
which is the only place a difference could show.

**Syllabus Doctor** now reads the outcomes by rules first and asks a model only when the rules find none: on the 28 dev
profiles the rules and Claude read the same outcomes (141 of 142), and the rules answer at once and offline.

**The request as shipped, measured (25 December 2026, evening).** The figures in the table were measured one question
per call. The app sends a paper's unsure questions in one request with the same prompt, so that form was measured too
(`node eval/tools/bloom-batched.js`, three calls to Claude through the app's own route):

| Questions the rules are unsure of | Rules alone | Rules + Claude, one request per paper | Time |
|---|---|---|---|
| dev part (58) | 58 of 58 | 56 of 58 (Claude agreed on 56, moved 2 away from the label) | 30 questions in 13.2 s; 28 in 11.0 s |
| held-out test part (23) | 17 of 23 | **23 of 23** (agreed on 17, corrected 6, broke none) | 23 questions in 13.0 s |

The same result as one question per call. The times showed a fault in the first version of the change: a flat 12-second
limit would have cut off every long paper (23 questions already took 13 s) and kept the rules' answers after the wait.
The limit now grows with the paper: 12 s up to a dozen questions, half a second more for each one after that, at most
25 s. The demo paper's three unsure questions took 2.1 s.
