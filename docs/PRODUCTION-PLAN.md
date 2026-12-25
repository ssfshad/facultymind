# FacultyMind — production plan

Started 25 December 2026 on the office PC, branch `fable/dec25`. The congress build stays `v1.0.0-rc1`:
nothing here changes it, and nothing here is merged into `audit/tests-and-benchmarks` until the home PC has
pulled it, run both suites and done the live checks at the end of this file.

## What was asked (25 Dec)

Take the features the app already has from competition level to production level. In the owner's words:
DASH should be "as efficient as JARVIS": do what it is told on the PC in plain language (files, the browser,
the internet), and when it cannot do something, say so or ask to be shown how. Email and Bloom's need
"extreme improvement".

## What "production level" means here

A feature is at production level when all of these hold, and each is checked by a test or a live check:

1. **It does what its screen says.** No button, sentence or reply claims something that did not happen.
2. **It fails in words a teacher can act on**, and never loses or corrupts what the teacher entered.
3. **Student names, IDs and marks never reach a cloud AI**, on any path, including chat history,
   attachments, pictures, DASH and screenshots.
4. **It is measured.** Accuracy claims come from `npm run eval` on a held-out split (QUALITY.md), or they are
   not made.
5. **It survives the unhappy day:** no network, a damaged database, a moved Desktop, a crashed window.

Four read-only audits on 25 Dec measured the distance to that bar. They are kept beside this plan's working
files, not in the repo; their findings are the IDs below (D = defect, P = work item, B = shell finding).

## Workstreams

Status: **done** = merged on `fable/dec25` with tests and both suites green; **doing** = someone is on it now;
**next** = specified, not started; **owner** = needs a decision or something only the owner has.

### DASH

| ID | What | Status |
|---|---|---|
| DASH-GUARD-CANON | The file guard holds when the home folder has another spelling (junction, moved profile, 8.3 name). Also the cause of the 5 tests that failed only on the office PC | done, `5f3c715` |
| DASH-BLIND | A task that never touches the screen takes no screenshot: faster, and nothing on screen is sent anywhere | doing |
| DASH-READS | What a file, a page, a folder listing or a command brought back reaches the next step whole. It was cut to 160 characters, so DASH answered from the first line | doing |
| DASH-CANT | "I cannot do that yet" said once and plainly, with **Teach me** and **Add to my list**; never a pretended success | doing |
| DASH-TEACH | The person explains the steps once; DASH follows them the next time that kind of request comes. A wish list for the rest | doing |
| DASH-TAINT | Once a task has read a file, the clipboard or a command's output, anything that sends words to the web shows exactly what would be sent and waits for a yes | doing |
| DASH-ASK | A question that needs a tool (the weather, what is in a folder, how much battery) goes to the agent, which finds out and answers. Before, a model with no tools guessed | doing |
| DASH-TOOLS: documents | Read what a file says (PDF, Word, Excel, slides, pictures). Create a Word document, an Excel workbook, a PDF. A file that holds student records is never read out | doing |
| DASH-TOOLS: web | Answer from the web with sources, read one page, download a file. No private addresses, no programs | doing |
| DASH-TOOLS: this PC | Volume, media keys, brightness, dark mode, Settings pages, battery and disk facts, screenshot, lock, sleep, restart with a card | doing |
| DASH-TOOLS: FacultyMind | One action that hands a request to FacultyMind itself (reminders, vault, email, schedule) from inside a longer task | next |
| DASH-SHIELD | Every DASH call to a cloud model passes the student-data guard; a screenshot of a window that shows student records is not sent | doing |
| DASH-OFFLINE-FAST | With no internet DASH goes to the local model at once instead of waiting 45 s for Claude to give up | doing |
| DASH-CLARIFY | Offer choices when unsure between two meanings | next |
| DASH-MEMORY | One screen that shows everything DASH remembers, with on/off and clear | next |

### Bloom's and Syllabus Doctor

| ID | What | Status |
|---|---|---|
| BLOOM-P2 | The upload path delivers the paper's real questions and marks (bare question numbers, "N.B." lines, sub-part marks, sections, `A[10]` read as 10 marks, OR-alternatives summed, roman sub-parts, Bangla-only questions). Measured: 59.8% of dev questions split correctly through upload against 99.3% for the splitter alone | doing |
| BLOOM-P3 | Use the level and CLO a paper prints next to a question instead of deleting them | doing |
| BLOOM-P5 | Fewer confident errors and false rejections; "please confirm" on anything not high confidence | doing |
| BLOOM-P8 | Question to CLO suggestion by topic first, level second | doing |
| BLOOM-P4 | Teacher corrections that are saved, and reused on the next paper; "Verify All" no longer promotes guesses | next |
| BLOOM-P10 | Lesson plan no longer overwrites ICE301's CLOs; HTML escaped; loose JSON accepted | next |
| BUG-SY2 + S1–S13 | Syllabus Doctor checks whether any week covers each outcome (it never did), reads DIU-layout profiles without the converter, never presents invented outcomes as the course's own | doing |
| BLOOM-P1 | A teacher-labelled benchmark, split by paper. Nothing about accuracy on real papers can be claimed without it | owner |
| BLOOM-P6/P7 | A trained classifier on the shipped embedding model, and reuse of teacher-verified near-duplicates | after P1 |

### Email

| ID | What | Status |
|---|---|---|
| EMAIL-P1 | Email text never reaches a cloud model through chat history | doing |
| EMAIL-P3 | "New email" means new: archiving mail on the phone no longer announces old mail | doing |
| EMAIL-P2 | A connection that fails clearly: expired, offline, permission missing; sign-in with `state` and PKCE on 127.0.0.1 | doing |
| EMAIL-P6 | Messages decoded correctly (charsets, nested parts, invites, local dates) | doing |
| EMAIL-P4 | One drafting path: "draft an email to…" produces a draft that can be sent, not a stub | doing |
| EMAIL-P5 | Sending that cannot go wrong quietly: late-send race, address lists, placeholders, editable draft | doing |
| EMAIL-P9 | Sender and VIP rules that work, read by code, never by a cloud model | doing |
| EMAIL-P8 | Categories validated; one definition of "student mail" | doing |
| EMAIL-P7 | An inbox beyond 20 messages, threads, actions on the Email screen | next |
| EMAIL-P10 | Thread summaries, "what needs my reply today", follow-ups | next |

### App shell

| ID | What | Status |
|---|---|---|
| EXPORT-DESKTOP | PDF exports go to the real Desktop wherever Windows keeps it. **Also wrong in RC1**, see below | done, `07aa29e` |
| SHELL-P2 | Attachments with student data stay local; a picture goes to a cloud model only after a yes; no grade statistics in cloud prompts | doing |
| SHELL-P3 | A damaged database shows a recovery screen, not "Create your PIN"; daily rolling backups | doing |
| SHELL-P4 | A crashed or frozen window can be reloaded or closed | doing |
| SHELL-P9 | Quit makes no AI call and is quick; a log that cannot throw, rotates and has a header | doing |
| SHELL-P5 | Typed chat falls back to the local model when Claude is offline, missing or signed out (issue #6 OFFLINE-1) | next |
| SHELL-P6 | Typed "export the BAETE report for ICE301" works as it does by voice (CHAT-EXPORT) | next |
| SHELL-P7 | A short, honest local-chat prompt; one teacher name; one context size (LOCAL-CHAT-PROMISES, LOCAL-RELOAD) | next |
| SHELL-P8 | The weak-CLO explanation no longer shows its first action twice (EXPLAIN-DUP) | next |
| SHELL-P10 | Demo data only in demo mode; onboarding that ends on a working AI; Portable Mode hidden until it works | next |

## Decisions taken by default

The owner can reverse any of these; each is the cautious reading of the rules in `.claude/CLAUDE.md`.

1. A printed Bloom's level on a paper is the answer by default; the classifier's disagreement is shown beside it.
2. OR-alternatives are one question for marks (the maximum of one alternative, not the sum).
3. A teacher's own correction is trusted at once; an imported record is not.
4. No email text is ever used as chat context for a cloud model.
5. A picture goes to a cloud model only after a yes for that picture.
6. Cloud prompts carry no grade statistics.
7. DASH's student-data shield is on; it has a setting (`studentShield`) and no switch on screen.
8. A damaged database is renamed, never deleted. Seven daily backups are kept in the data folder.
9. The quit-time "reflect on today" call is removed, and old reflections are no longer put into prompts.
10. Sender and VIP email rules are read by code only: a teacher's sentence can name a student.
11. Syllabus Doctor does not fall back to a provider the teacher did not choose.

## Before the congress, on the RC1 build (no code change)

1. **BAETE PDF export.** RC1 writes to `C:\Users\<name>\Desktop` by a fixed path. On the competition laptop open
   `%USERPROFILE%\Desktop` in File Explorer. If it is not found (OneDrive has moved the Desktop), create a folder
   named `Desktop` in `C:\Users\<name>`; the PDF will land there.
2. **Typed chat with Wi-Fi off** waits 45 to 90 seconds and then shows an error. Stay with clicks on stage.
3. **Do not close and reopen the app with Wi-Fi off.** It stays alive without a window for up to 30 seconds, and
   starting it again in that time does nothing.

## Needs the owner

- A teacher-labelled Bloom's benchmark (BLOOM-P1): papers with the level printed per question, a second rater
  for about 300 questions.
- The Gmail OAuth client: a verified FacultyMind client, or a DIU Workspace internal app. Until then the
  sign-in expires every 7 days.
- `gmail.modify` for mark-as-read and archive.
- A code-signing certificate, an update channel, and a supported Electron major (32 is end-of-life).
- The default teacher name is "Shihan Fardin" in every install; a product install should ask.

## How the work is organised

- One owner per file at a time. Work that needs `main.js` or other shared files happens in its own git
  worktree on a `wt/<name>` branch and is merged after review.
- Every commit is verified in a clean worktree (`npm test` and `src/dash2/test`) before it is pushed.
- Agents never run on the Fable model (working rule 7). Their work is reviewed before it is merged.

## Live checks for the second PC

Added as each workstream lands.
