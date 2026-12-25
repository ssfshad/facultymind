# FacultyMind — production plan

Started 25 December 2026 on the office PC, branch `fable/dec25`. The rehearsed congress build stays the tag
`v1.0.0-rc1`: nothing here changes it, and nothing here goes into `audit/tests-and-benchmarks` until the second
PC has pulled the branch, run both suites and done the live checks at the end of this file.

## What was asked (25 Dec, in the owner's words, in order)

1. Take the app from competition level to production level. DASH should be "as efficient as JARVIS": do what it
   is told on the PC in plain language (files, the browser, the internet), and when it cannot do something,
   say so or ask to be shown how. Email and Bloom's need "extreme improvement".
2. "Not only DASH, Email or Bloom's: the whole project overall", a product for every university. **Claude is the
   default model, a local model (qwen) is the backup**, and the supervisor wants the two compared with numbers:
   time, accuracy, efficiency. Show how fast and accurate the agent is, and that it reaches the whole app and
   the whole PC.
3. The look is dull: modernise it, dark mode first, as the last task.

## What "production level" means here

A feature is at production level when all of these hold, each checked by a test or a live check:

1. **It does what its screen says.** No button, sentence or reply claims something that did not happen.
2. **It fails in words a teacher can act on**, and never loses or corrupts what the teacher entered.
3. **Student names, IDs and marks never reach a cloud AI**, on any path: chat history, attachments, pictures,
   DASH, screenshots.
4. **It is measured.** Accuracy claims come from `npm run eval` on a held-out split (QUALITY.md), from
   `npm run compare`, or from `node bench/dash-live.js`; otherwise they are not made.
5. **It survives the unhappy day:** no network, a damaged database, a moved Desktop, a crashed window.

## Where it stands

Every row marked done is merged on `fable/dec25` with its tests, and the head was verified in a clean checkout
before each push. "Live" says whether a person or a script has seen it in the running app.
The detail of every item is in `.claude/BUGLOG.md`, section "2026-12-25 onward".

### DASH

| What | State | Live |
|---|---|---|
| Acts without the screen: files and folders, Word / Excel / PDF files, web answers and downloads, volume, brightness, theme, settings pages, screenshots, PC facts. No screenshot is taken for a task that never touches the screen | done | benchmark |
| Acts on the screen of another program (clicks, typing), starting blind and looking only when it must | done | benchmark (Calculator) |
| "I cannot do that" is one plain sentence with **Teach me** and **Add to my list**; taught steps are used next time; an order with a verb no rule knows reaches the agent instead of being answered with steps to follow | done | live runs, benchmark |
| Privacy: every cloud call passes the student guard; a file of student records is never read out; a question naming a student is not sent to the web; a screenshot showing a student record is held back; after reading a file, anything sent to the web is shown on a card first | done | benchmark (records file) |
| Offline: answers at once from the local model, or says the internet is not reachable | done | not seen live (no local model on the office PC) |
| Reaches FacultyMind itself: opens any screen, runs its commands; a file on the PC is DASH's even when the ask also names a FacultyMind word; FacultyMind comes to the front when asked from another program | done | benchmark |
| Folders Windows keeps elsewhere (OneDrive, another drive) are used and indexed | done | live run |
| Offer choices when unsure between two meanings (DASH-CLARIFY); one screen for everything DASH remembers (DASH-MEMORY) | next | |

### Bloom's Engine, ShadSync, Syllabus Doctor

| What | State | Live |
|---|---|---|
| An uploaded question paper is read like a pasted one; printed levels and CLO tags are read; "Or" alternatives are one question; the CLO is suggested by topic first | done | hero-flow test |
| The demo paper and marks sheet give the rehearsed result, pinned by a test (`tests/integration/hero-demo.test.js`) | done | compared with `v1.0.0-rc1` |
| Syllabus Doctor checks every outcome against every week and says how sure it is ("no week covers this" only when nothing of the outcome is in the plan; otherwise "please check") | done | not seen live |
| The screens and both exports show the new results: source of each level, "Please confirm" with a dropdown (low confidence or a disagreement only), "Not taught in any week" / "Please check", saved-to place | done | seen in the real app (screenshots) |
| A teacher's correction is reused on the next similar question; the knowledge-base import reads a model's JSON tolerantly | done | not seen live |
| Claude first for the questions the rules are unsure of (one request, 12 s limit, through the privacy guard), the local model as backup; offline unchanged (AI-ROUTE) | done | hero flow by the screen: 3 questions checked, 2.6 s |
| The whole hero flow by the screen (upload, result, marks import, join preview, attainment, explanation) with the demo files | done | script-driven in the real app: 9.9 s, no page errors |
| A teacher-labelled Bloom's benchmark (BLOOM-P1). Without it nothing can be claimed about real papers | owner | |

### Email

| What | State | Live |
|---|---|---|
| New mail is mail that arrived; a connection that fails says so; messages decode correctly; Load more, unread and attachment marks | done | **fake Gmail only** |
| "Draft an email to ..." gives a real draft with Send; sending cannot go wrong quietly; a new email keeps its own subject; rules are read by code; mid-conversation drafting and rules reach their handlers | done | **fake Gmail only** |
| Long headers folded; several recipients; search dates in local time; a stale-inbox warning | done | **fake Gmail only** |
| Cc and reply-all, quiet hours, threads, "what needs my reply today" | next | |

### The rest of the app

| What | State | Live |
|---|---|---|
| Every other menu and button (Schedule, Vault, both portals, ShadSync screens, Settings, chat, onboarding): crawled in the real app, 133 controls on the final build, 0 faults (`tests/ui/crawl.js`) | done | crawl |
| Switching screens no longer depends on an animation ending (it stuck when the window was covered) | done | re-check with the benchmark |
| Chat privacy: no email text as cloud history; student files stay local; a picture only after a yes; no grade statistics, email addresses, phone numbers or roll numbers in cloud prompts | done | not seen live |
| Start-up and shutdown: a damaged database gets a recovery screen and backups; quitting is quick and makes no model call; a frozen window can be got out of; a crash log that holds no personal text | done | not seen live |
| PDF exports go to the real Desktop wherever Windows keeps it. **Also wrong in RC1**, see below | done | not seen live |
| A stored OpenRouter key is used only when OpenRouter is the chosen provider (Bloom's, lesson plans, Syllabus Doctor) | done | |
| Typed chat with no internet: the local model answers at once, or one plain sentence says the internet is not reachable (it waited 45 to 90 seconds) | done | not seen live |
| Typed "export the BAETE report" works as it does through DASH (SHELL-P6) | done | seen in the real app: PDF saved 1.9 s after the ask |

### Numbers

| What | State |
|---|---|
| `npm run compare`: Claude and the local model on the same tasks; `docs/AI-COMPARISON.md` is the page for the supervisor. The Claude half is measured (151 calls, no failures). **The local half needs a PC with Ollama: `npm run compare -- --only local`** | done / owner |
| `node bench/dash-live.js`: DASH in the real app through 22 asks, checked automatically; `docs/DASH-BENCH.md`. With Claude: **22 of 22 right, median 2.9 s** (two runs, both 22 of 22). **A local-model run needs a PC with Ollama: `--source local`** | done / owner |
| Start-up on the office PC, this branch against `v1.0.0-rc1`: window shown after 0.92 s (RC1: 0.91 s) on a warm start, 6.1 s (RC1: 5.3 s) on the very first launch, which creates and seeds the database | measured |
| `npm run eval`: question extraction 126 of 126 on held-out papers; Bloom's level by rules alone 35 of 41 (85.4%, target 90%); Syllabus gaps 88.2% precision, 93.8% recall (target 90%) | measured, two targets not met |
| Bloom's level with Claude checking the unsure questions (the default when online): 41 of 41 on the same held-out set (`node eval/tools/bloom-batched.js`: the 23 unsure ones 23 of 23, rules alone 17). Synthetic questions; nothing is claimed about real papers | measured |

### Look

| What | State |
|---|---|
| A dark-first design layer (`src/renderer/styles/design.css`): tokens, the shell, ShadSync, Bloom's, Syllabus Doctor, Email, Vault, Schedule, onboarding, PIN, recovery; light theme kept correct; contrast checked | done |
| Second pass: line icons or words instead of emoji in most text the code writes, Settings rows, recovery, both portals, the chat screens, the Bloom's result table | done |
| Third pass (RENDERER-3): no emoji as icons in any renderer script or in index.html; the Knowledge Base, the Syllabus buttons, the progress line, chat action text | done |
| The floating DASH panel, opened with a real mouse press in both themes: one-line box, no "Always online" (FLOAT-INPUT); the below-threshold mark and the export button on the attainment screen (BADGE-GAP, EXPORT-LABEL) | done, seen in the real app |
| Left over: five email-card button labels the main process writes still carry an emoji; the four `*-preview.html` mock-ups (nothing loads them) | next |

## Decisions taken by default

The owner can reverse any of these; each is the cautious reading of `.claude/CLAUDE.md` and of the three asks above.

1. A level printed on a paper is the answer by default; the classifier's disagreement is shown beside it.
2. "Or" alternatives are one question for marks (one alternative's maximum, not the sum).
3. A teacher's own correction is trusted at once; what a model or an import wrote is not.
4. No email text is ever used as chat context for a cloud model.
5. A picture goes to a cloud model only after a yes for that picture.
6. Cloud prompts carry no grade statistics.
7. DASH's student shield is on. **A screenshot is held for a student record (an ID, a full name, a roster, a
   name beside words about marks or attendance), not for one common first name on an ordinary screen;
   `studentShield: 'strict'` puts the stricter rule back. Which is the default is the owner's call.**
8. A damaged database is kept, never deleted; seven backups are kept in the data folder.
9. The quit-time "reflect on today" model call is removed; nothing a model wrote about the teacher goes back
   into a prompt unseen.
10. Email rules are read by code only: a teacher's sentence can name a student.
11. No provider the teacher did not choose is used as a fallback (OpenRouter), in any module.
12. **Claude first, local as backup, for the Bloom's questions the rules are unsure of** (to switch it off for one
    start of the app, for example on stage with Wi-Fi on: set the environment variable `FM_BLOOMS_CLOUD_PASS=0`;
    with Wi-Fi off nothing is sent anyway): the held-out numbers
    favour it (23 of 23 against 17 of 23 for rules alone, also with the one-request form the app sends) though the
    dev set could not show a gain.
13. Portable Mode is hidden (it never worked); first-launch API keys are optional (the Claude login is the default).
14. Copy changed by the redesign: "Students below the threshold" (was "At-Risk Students"), sentence-case card
    titles, "Schedule" (was "Smart Schedule Manager"). These headings also print in the BAETE PDF.

## Before the congress, if the RC1 build is the one shown (no code change)

1. **BAETE PDF export.** RC1 writes to `C:\Users\<name>\Desktop` by a fixed path. On the competition laptop open
   `%USERPROFILE%\Desktop` in File Explorer. If it is not found (OneDrive has moved the Desktop), create a folder
   named `Desktop` in `C:\Users\<name>`; the PDF will land there.
2. **Typed chat with Wi-Fi off** waits 45 to 90 seconds and then shows an error. Stay with clicks on stage.
3. **Do not close and reopen the app with Wi-Fi off.** It stays alive without a window for up to 30 seconds, and
   starting it again in that time does nothing.

## Needs the owner

- **Which build to show.** `v1.0.0-rc1` is rehearsed. `fable/dec25` is far ahead of it and passes every
  automatic check, but nobody has rehearsed it and its email work has not met a real Gmail account.
- A teacher-labelled Bloom's benchmark (BLOOM-P1).
- The Gmail OAuth client: sign-in returns to `http://localhost:3000/oauth2callback`, as in the rehearsed
  build, so a client of either type that worked there works here (EMAIL-REDIRECT); a "Desktop app" client is
  the one to create for a new install. A verified client or a DIU Workspace internal app ends the 7-day expiry.
- `gmail.modify` for mark-as-read and archive.
- A code-signing certificate, an update channel, and a supported Electron major (32 is end-of-life).
- The default teacher name is "Shihan Fardin" in every install; a product install should ask.
- A stray tracked file at the repository root, named like a Windows path (`C:Users...proposal_text.txt`).

## How the work was organised

- One owner per file at a time. Parallel work ran in git worktrees on `wt/<name>` branches (agents in three
  waves, none on the Fable model, per working rule 7) and was merged after review.
- Every pushed head was verified in a clean checkout: `npm test` and `src/dash2/test`.
- DASH was driven in the real app after each change (`bench/dash-live.js`); that is where most of its faults
  were found.

## Live checks for the second PC

Run these in order on the second PC. Steps 1 to 4 need no hands; the rest take about twenty minutes.

1. `git fetch && git checkout fable/dec25 && npm ci && npm test` — expect 0 failed.
2. `node --test src/dash2/test/*.test.js` (from Git Bash) — expect 0 failed.
3. `node bench/dash-live.js` — DASH in the real app, 22 asks; it prints one line per ask and writes
   `docs/DASH-BENCH.md`. With Ollama running: `node bench/dash-live.js --source local` as well.
4. With Ollama running and `qwen2.5:3b-instruct` pulled: `npm run compare -- --only local`, then
   `npm run laptop-check:full` (the hero flow with the local model, timed).
5. Start the app (`npm start`). First launch: the keys page says keys are optional; PIN; the main window is dark.
6. Hero flow by hand with the demo files (`node scripts/make-demo-files.js`): Bloom's Engine → CLO Mapper →
   upload the paper → five rows C1 to C5, each saying where its level came from → ShadSync → import the marks
   sheet → the join preview names the paper's questions → attainment 67.5 / 63.4 / 42.4 / 43.9 → the
   explanation for CLO3 and CLO4 → Export BAETE: the message names the folder, and the PDF is there.
7. Syllabus Doctor with a real course profile: firm gaps read "Not taught in any week", doubtful ones "Please
   check"; the Markdown and PDF exports say the same.
8. DASH, typed: "create a folder called Exams", "what is in my downloads folder", "what is the weather in Dhaka",
   "open the calculator and work out 12 times 12", "water the plants in my office" → **Teach me** → type the
   steps → ask again.
9. DASH, by voice with the talk key: "open the schedule", "open syllabus doctor", "open my vault" while another
   window is in front: FacultyMind comes forward and shows each screen.
10. Wi-Fi off: ask DASH a question (an answer from the local model at once, or one sentence saying the internet
    is not reachable); close and reopen the app (it opens); the hero flow of step 6 still works.
11. Email, **with a real Gmail account** (never done yet): connect (the browser comes back to
    `localhost:3000`, the address the rehearsed build used, and the page says "Gmail connected"; if Google shows
    "redirect_uri_mismatch" instead, note it: that would mean port 3000 was in use);
    archive three emails on the phone (no alert); send yourself one (one alert; clicking it opens that email);
    "write an email to <colleague> about ..." → the draft card → Send → it arrives **without "Re:"**; reply in a
    long thread (it stays in the thread).
12. Light theme: every screen is readable, the level dropdown in Bloom's too, and the window buttons follow.
13. Settings three times, then Export once: one dialog.
14. A real profile: start once, check that `<userData>\backups` holds one copy and that students, marks and the
    vault are as before. (No table or column changed since `v1.0.0-rc1`; the backup is new.)
15. Start the app once with `FM_BLOOMS_CLOUD_PASS=0` and Wi-Fi on, upload the demo paper: no row says "checked
    by Claude".
16. Typed into the app's own chat: "export the BAETE report for ICE301" → the reply shows once, ShadSync opens,
    its message names the PDF. Then "write a paragraph about the BAETE report for my dean" → a chat answer and no PDF.
17. The round DASH button at the bottom right, on any screen but DASH AI: it opens on a click, its box is one
    line, and a typed question is answered there.
