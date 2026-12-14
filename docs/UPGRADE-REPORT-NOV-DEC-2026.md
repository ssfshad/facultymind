# FacultyMind upgrade report: end of November to 12 December 2026

## One-page summary

**Period.** Starting point: the last version dated before 1 December (`6b81ed3`, 28 November). No new work is dated between 28 November and 6 December. Work finished up to 28 November is not counted. Updated 14 December with the two changes of 12 December (`8216b6e`, `dfd011b`).

**Size.** 110 changes up to the tip of `fable/dec11-bugs` (`dfd011b`, 12 December), not counting merges: 373 files, 63,009 lines added, 872 removed. The two 12 December changes alone: 10 files, 400 lines added, 14 removed. A large share of the added lines is the assistant's voice and screen-control code, added in one step on 7 December, so this is not all newly written. Of the unmerged branches, `fable/todo-bugs` has its own 10 changes (21 files, 357 lines added, 43 removed) and `fable/demo-files` 2 changes (1 file, 114 lines added). A documentation-corrections branch is already merged.

**The seven main upgrades**

1. **DASH**, FacultyMind's assistant, gained voice control, dictation and PC control.
2. **Chat can act**: it saves and opens vault items, adds and deletes classes, and reminders now actually go off.
3. **Email** is always visible and announces new mail. It can search, reply with your approval and, on a not-yet-merged branch, send new mail.
4. **Schedule** can import the department class routine and fill in a teacher's week (not yet merged).
5. **The main accreditation flow** (question paper to BAETE PDF) was rehearsed twice with Wi-Fi off on the presentation laptop and passed.
6. **Documents for judges and users**: requirements documents, a demo script, a plan to 26 December and a demo kit.
7. **Vault search reads inside files** (12 December): the words inside PDFs, Word files, scans and pictures, spreadsheets and slides can be searched, and dropping several files on the Vault saves them all (not yet merged).

**Where the work is**

| Place | What it holds | State |
|---|---|---|
| Demo build (`f51374b`, integration branch) | Work up to the morning of 11 December | The frozen version for the 12 December demo |
| `fable/dec11-bugs` | Live-test fixes, routine import, Settings redesign, demo kit; on 12 December, Vault drop fix and search inside files | Not merged |
| `fable/todo-bugs` | 10 known-bug tests closed, plus 2 other fixes | Not merged, on hold until after the demo |
| `fable/demo-files` | A script that recreates the two demo files | Not merged |

**Not yet finished or verified**

- **Email filters do not work in the demo build.** They never saved in the real app. The fix is on `fable/dec11-bugs` and has not been seen live.
- **Most of the 11 December fixes have not been seen working in the real app.** Neither have most of the 9 December email and file features.
- **Voice has no command-by-command results.** It was tried live on 11 December: an earlier run found failures, and by Shad's account a later run went well. The fixes from both runs are on `fable/dec11-bugs` and have not been re-checked.
- With Wi-Fi off, chat on "Claude (my login)" waited 90 seconds and then failed.
- **"Student data never leaves the laptop" is only fully true for FacultyMind's own AI path.** DASH has cloud paths without the name-and-ID filter (see Privacy).
- **Vault search inside files has not been seen live**, and only files saved after 12 December are searchable by their contents. Separately, on 12 December typed letters did not appear in the Vault search box in the live app; not yet reproduced.
- **Question-level accuracy has not changed**: 67.7% on real past questions, against a 90% target.
- **No teacher has used FacultyMind yet.**

---

## How to read this report

| Mark | Meaning |
|---|---|
| **Live** | The project records say it was seen working in the running app |
| **Built** | Written and tested automatically, but no record that it was seen live |
| **Open** | Not done, or known to be broken |

| Where | Meaning |
|---|---|
| **Demo** | In the demo build |
| **Dec11** | Only on `fable/dec11-bugs` |
| **Todo** | Only on `fable/todo-bugs` |

"Live" from 7 December usually means a click-through on a test profile with made-up data. A general remark that DASH "performed very well" on 11 December is not counted as proof for any single item.

---

## Before and after, by area

### OBE / ShadSync

| Before (28 Nov) | Now | Mark | Where |
|---|---|---|---|
| Marks sheet to CLO/CO/PO results, explanation of weak CLOs and BAETE PDF already ran end to end in about 18 seconds of computer time | Same flow, rehearsed twice with Wi-Fi off on the presentation laptop. Both runs passed, with the provider set to "Claude (my login)" | Live | Demo |
| "Manage Data" could show a raw database error | Course is picked from a list, with plain messages | Live | Demo |
| Asking which CLO is weakest gave a vague sentence | Answers with the course's real numbers | Built | Demo |
| BAETE export showed a pop-up box | Shows an in-app notice | Built | Demo |
| Typing "export the BAETE report" in chat did not export | Still does not | Open | |
| The weak-CLO explanation repeats its first suggested action | Not fixed | Open | |

### Bloom's Engine and Syllabus Doctor

| Before | Now | Mark | Where |
|---|---|---|---|
| Lesson Plan ignored the chosen AI provider and was slow | Uses the provider you chose | Built | Demo |
| Knowledge Base import accepted images only | Also reads PDF and Word question papers, page by page | Built | Dec11 |
| Imported questions were all saved under course "UNKNOWN" | Saved under the course typed in | Built | Dec11 |
| Review screen was unreadable (text one letter per line) | Layout fixed | Built | Dec11 |
| Plain text uploads failed on installed copies | Read directly | Built | Todo |
| Syllabus Doctor silently dropped very short course outcomes | Keeps them | Built | Todo |
| 67.7% correct on real past questions | 67.7%, unchanged. The answer key was not made blind | Open | |
| (not recorded) | Syllabus Doctor can mark an outcome as covered when no week covers it | Open | |

### DASH, FacultyMind's assistant

| Before | Now | Mark | Where |
|---|---|---|---|
| A typed chat assistant and a press-and-hold microphone that used a cloud service. No voice control, dictation or PC control | Voice control, dictation and PC control, with the assistant's own screens inside FacultyMind and one tray icon | Built | Demo |
| Only the first chat message was ever acted on | Clear commands are acted on at any point in a conversation | Live | Demo |
| No voice control of FacultyMind | Voice and typed overlay requests run FacultyMind | Built | Demo |
| No fallback when the internet is out | Voice side falls back to the local model | Built | Demo |
| No PC control | Opens apps, brings windows to the front, creates text files, saves attachments to a named folder | Built | Demo |
| No dictation | Dictation types what you say; a fix stops lines appearing twice | Built | Demo |
| Not possible | "Copy the video link" by voice | Live | Dec11 |
| Not possible | "Play the first video" clicks a video (it only pressed play/pause before) | Built | Dec11 |
| Not possible | Opens the browser or File Explorer even when the Start menu search misses them | Built | Dec11 |
| Not possible | The demo voice commands tested in 21,792 generated wordings | Built | Dec11 |
| Not possible | Voice calibration with 24 lines, demo lines first | Built | Dec11 |
| Not possible | Dictation takes over even while a voice command is being heard | Built | Dec11 |
| Not possible | Asking you to clarify, or offering to be taught | Open | |

Note: when you press the dictation key during a spoken command, that command is dropped.

### Schedule

| Before | Now | Mark | Where |
|---|---|---|---|
| A class could be edited but not deleted | Delete button, with confirmation | Built | Demo |
| Classes could not be added or deleted by chat | Both work, with a confirm button | Live | Demo |
| Reminders were saved but never went off | Windows notification with Done and Snooze; list and cancel by chat | Live | Demo |
| "30 minutes before the class on Saturday" set 09:00 | Looks up the class in the timetable | Built | Dec11 |
| Spoken times such as "3 a. m." were misread | Understood | Built | Dec11 |
| Classes typed in one at a time | Import the department routine (PDF, Excel or CSV) and enter a teacher's initial | Built | Dec11 |
| Saving could store a class several times | Saves once | Built | Dec11 |
| 24-hour time only | 12-hour (default) or 24-hour for class times | Built | Dec11 |

Known limits: routine import ticks "replace my timetable" by default; "12 tonight" is read as noon; an evening slot such as "7:30-9:00" is not read.

### Email

| Before | Now | Mark | Where |
|---|---|---|---|
| Hidden unless a "Labs" switch was on | Always shown | Live | Demo |
| Clicking an email did nothing | Full reader with attachments | Built | Demo |
| Inbox waited for AI sorting before showing anything | List appears at once | Built | Demo |
| An expired Gmail sign-in gave no reason | Explains and asks you to reconnect | Built | Demo |
| New-mail alerts only with the background assistant on | Announced in chat, with Summarise, Show whole email, Open attachment, Save to Vault | Live | Demo |
| No search | Search by sender, topic, date or attachment | Built | Demo |
| No sending | Reply drafted, sent only when you approve | Built | Demo |
| No memory of mail | Encrypted local memory, off until you turn it on | Built | Demo |
| Filter rules were saved but never applied | **Still broken in the demo build** | Open | Demo |
| Not possible | Filters ("hide ads", "show only ads") and today's email count | Built | Dec11 |
| Not possible | Send a new email by chat or voice, with approval | Built | Dec11 |
| Many wrong "OTP" labels; sorting saw only the start of a message | Fewer wrong "OTP" labels; sorting reads the message body on the local model | Built | Dec11 |
| Abandoned Gmail sign-in blocked the next attempt | Fixed | Built | Todo |
| Same risk | Gmail sign-in may expire every 7 days if the Google app is still in Testing mode | Open | |

### Vault

| Before | Now | Mark | Where |
|---|---|---|---|
| Hidden behind the Labs switch | Always shown | Live | Demo |
| A dropped file became a note | Any file kept encrypted; find, open and delete by chat | Live | Demo |
| A "Pin" button did nothing; dates were 6 hours off | Button removed; local time | Built | Demo |
| A saved item was not found mid-conversation | Searches the vault | Built | Demo |
| Not possible | "Save this link in the vault" takes the copied link | Built | Demo |
| Not possible | Also works when you say "save it" after copying | Built | Dec11 |
| Not possible | "What link have I saved?" lists your links | Built | Dec11 |
| Dropping files on the Vault did nothing (12 December, live): the app-wide drop area covered it, so only the first file went elsewhere | Every dropped file is saved, encrypted | Built | Dec11 |
| Search matched a file by its name only | Also finds every word typed inside files and notes (PDF, Word, scans and pictures through OCR, Excel, PowerPoint, plain text), with a snippet of where. Works in the Vault search box and in chat. The text is read in memory and stored encrypted; no AI model is used | Built | Dec11 |
| (not recorded) | Typed letters do not appear in the Vault search box (seen live 12 December, not reproduced) | Open | |

Known limit: files saved before 12 December are not searchable by their contents; delete them and drop them again.

### Settings and interface

| Before | Now | Mark | Where |
|---|---|---|---|
| Labs switch hid core screens | Labs now controls only the background assistant | Live | Demo |
| Quick Portal's Back, Forward, Reload and browser buttons did nothing | Buttons wired and the address bar follows the page (both portal sites were seen to load) | Built | Demo |
| Thought journal stayed on "Loading..." | Shows a message | Built | Demo |
| Microphone click did nothing and gave no hint | Shows a hint or says what is missing | Built | Demo |
| Fonts loaded from outside; chat flickered | New DASH screen; fonts stored in the app; chat no longer flickers | Built | Demo |
| Settings was one long list | Five sections with a side menu | Built | Dec11 |
| Drop-down list was white in dark mode | Follows the theme. More dark-mode faults were reported but not documented | Built / Open | Dec11 |
| "Open BLC" in chat said the portal was coming later | Opens the portal | Built | Todo |

### Privacy and security

| Before | Now | Mark | Where |
|---|---|---|---|
| (not recorded) | Microphone, clipboard and notification access limited to FacultyMind's own pages | Built | Demo |
| Developer tools off in installed builds | Closed in every window | Built | Demo |
| (not recorded) | Email logs hold no inbox content | Built | Demo |
| (not recorded) | The automatic check for unfiltered cloud calls covers more providers | Built | Demo |
| Replies drafted for mail with student-related words stayed local | **Loosened by decision on 9 December:** only a real student ID, name or student address keeps a draft local | Built | Demo |
| PIN lockout was cleared by restarting | Survives a restart | Built | Todo |
| A number sent as a PIN caused a program error | Plain message | Built | Todo |

**Still open**

- DASH's own Claude calls skip the name-and-ID filter.
- The screen-control feature sends screenshots and page text to Claude without redaction.
- Email sorting sends the sender and first line of each email to Claude.
- The chat microphone sends audio to a cloud service.
- Email memory keeps sender and recipient addresses unencrypted.
- The database file as a whole is not encrypted. Student names, IDs and vault items are; marks are not.
- Four older audit items: the Google sign-in lacks a standard anti-forgery check, one encryption setting uses a fixed value, third-party packages have known vulnerabilities, and a local settings file with Google credentials is still to be removed.

### Other: AI engine and installer

This group was added because these items fit none of the areas above.

| Before | Now | Mark | Where |
|---|---|---|---|
| The local model was loaded in advance only with Labs on | Loaded at every start and kept ready for 30 minutes (6 December) | Built | Demo |
| At every start, "Claude (my login)" could be switched to Local AI | Your choice is kept | Built | Demo |
| Not possible | One locked-down Claude sign-in shared by FacultyMind and the assistant | Built | Demo |
| Not possible | The local model service starts only when needed and stops at quit | Built | Demo |
| Installer did not carry the voice parts | Installer includes the voice workers, and the build fails without them | Built | Demo |
| Some cloud model names were retired | Updated, and changeable in settings | Built | Todo |

---

## New features

| Feature | Mark | Where |
|---|---|---|
| Voice control, dictation, PC control and assistant screens in DASH | Built | Demo |
| Chat control of vault, schedule and reminders | Live | Demo |
| New-email alerts with action buttons | Live | Demo |
| Email reader with attachments | Built | Demo |
| Email filters by sentence (broken until the Dec11 fix) | Open | Demo |
| Email search, reply with approval | Built | Demo |
| Encrypted email memory (off by default) | Built | Demo |
| Text file creation and attachment saving | Built | Demo |
| Save a copied link to the vault | Built | Demo |
| Send a new email by chat or voice | Built | Dec11 |
| Import the department class routine | Built | Dec11 |
| 12 or 24-hour time setting | Built | Dec11 |
| PDF and Word import for the question Knowledge Base | Built | Dec11 |
| Vault search inside files (12 December) | Built | Dec11 |
| Voice calibration (now 24 lines) | Built | Dec11 |
| Cloud model names can be changed in settings without a new release | Built | Todo |
| Script to recreate the demo files (made-up data). Files from its first version were used in the rehearsal | Live | `demo-files` |
| A later footer fix to that script, not re-run | Built | `demo-files` |

## Bugs fixed

The short codes are the project's own bug IDs.

**Live (all in the demo build)**

| IDs | In plain words |
|---|---|
| LAB2 | Email, Vault and portals were hidden |
| SS6 | Raw database error |
| DASH-1 to DASH-4, V2, RM1 | Chat did not act on vault, schedule and reminder requests |
| DASH-5, DASH-6, E1, E3 | Missed or doubled email alerts and related chat faults |

**Built, not seen live**

| IDs | In plain words | Where |
|---|---|---|
| BL11, AI3, SS8 | Chosen AI provider ignored or switched; vague "weakest CLO" answer | Demo |
| SCH3, SET2, VC2 | No class delete; endless "Loading"; silent microphone | Demo |
| VA4, VA5, PT1 | Dead Pin button; wrong dates; dead portal buttons | Demo |
| EM1 to EM4 | Email could not be opened, was slow, started things twice, hid sign-in errors | Demo |
| EF1, EM5, EM6 | Filters ignored (not fully fixed, see ER1); no send code; no search. (This EM5 is not BUG-EM5, the expired Gmail sign-in, which is still open) | Demo |
| FS1, FS2, CR1 | No file creation; attachments limited; typed PC commands misrouted | Demo |
| DICTATION-DUP, EMAIL-FOCUS | Dictation typed twice; "reply to it" could pick the wrong email | Demo |
| ER1, EF2, EC1, EM7 | Filter never saved; "show ads" cleared filters; wrong email count; could not send new mail | Dec11 |
| RM2, REMINDER-SPOKEN, SCH-DUP | Wrong reminder time; spoken times; duplicate classes | Dec11 |
| KB-PDF, KB-COURSE, KB-ROW | Knowledge Base import and review faults | Dec11 |
| VAULT-CLIP2, EMAIL-CAT | "Save it" after copying; wrong OTP labels | Dec11 |
| VAULT-DROP | Dropped files were not saved in the Vault (12 December) | Dec11 |
| DEMO-BROWSER, PLAY-1, DICT-WINS, UI-SEL | Browser would not open; "play" did nothing; dictation answered; white drop-down | Dec11 |
| QA-DEC11 | Final review: voice and chat rules that caught ordinary sentences | Dec11 |
| A1, A2, B9, MR1, MR2, SY1, C1, B12, HARDEN-1, HARDEN-2 | The 10 known-bug tests (B9 already worked; only its marker was removed) | Todo |
| BL12, B10 | Text uploads failed; cloud model names were retired | Todo |

**Live on the Dec11 branch:** DH-LINK ("copy the video link" worked in the 11 December run).

## Quality work

| Before | Now | Mark |
|---|---|---|
| 381, then 388 tests, with 14 known bugs waiting | 974 tests with 10 waiting on the demo build | Built |
| No test suite for the assistant | A separate suite of 234 or more tests | Built |
| No tests of different command wordings | 21,792 generated wordings of the demo commands run through the real routing (`dec11-bugs`) | Built |
| Main flow not run on the presentation laptop | Rehearsed there twice with Wi-Fi off | Live |
| 8 GB laptop run with the local model not yet repeated | Repeated on 6 December | Live |

The accuracy test results and speed benchmark files did not change in this period.

### Test counts

These come from different versions and PCs, so do not add or compare them directly. "Todo" means a known bug with a test waiting for its fix.

| Version | When | Main tests | DASH tests |
|---|---|---|---|
| Starting point | 27 Nov | 381, then 388 later that day; 0 fail, 14 todo | Did not exist |
| After the screen sweep | 7 Dec | 409; 0 fail, 14 todo | Did not exist |
| After the assistant's voice code was added | 8 Dec | 698; 0 fail, 10 todo | not recorded |
| After the 9 December features | 9 Dec | 970; 0 fail, 10 todo | 215; 0 fail |
| Demo build, home PC | 11 Dec | 974: 963 pass, 0 fail, 1 skipped, 10 todo | 234 (recorded for the previous version) |
| `todo-bugs`, office PC | 11 Dec | 984: 983 pass, 0 fail, 0 todo | not recorded |
| `dec11-bugs`, office PC | 11 Dec | 1057 pass, 4 fail, 10 todo | 242 pass, 5 fail |
| `dec11-bugs` with the 12 December changes | 12 Dec | 12 new tests added (2 for Vault drop, 10 for search inside files); full run not recorded | not recorded |

The 4 failures happen where a document converter program is missing, and are fixed on `todo-bugs`. The 5 DASH failures are file-path tests that also fail on the unchanged base on that PC.

### Measurements and checks

| Item | Result | Mark |
|---|---|---|
| Main flow, 8 GB laptop, local model, browser and Word open (6 December) | 50.6 seconds; 107.8 seconds including model load. The laptop still ran short of memory | Live |
| Rehearsal with Wi-Fi off (11 December) | Every step passed in both runs | Live |
| DASH's idle processor use (8 December) | 4.2% down to about 1.8% of one core | Live |
| Choice of local model | The smaller model (qwen2.5:3b) stays the default for 8 GB laptops | Live |
| Every screen clicked through (7 December) | 12 bugs recorded as fixed; only some were re-checked afterwards | Live |
| Final pre-demo review (11 December) | Two independent reviews; no demo blocker found | Built |
| Accuracy test suite and speed benchmark files | Not changed in this period | |

### Documents added

Business and functional requirements (112 functional and 20 non-functional), demo script updates, the plan for 13 to 26 December, a handover record, and a demo kit (poster, features slide, pitch document, animated showreel, do-and-don't sheet). The demo kit is on `dec11-bugs`; the showreel was checked as still frames only.

## Other open items

- No installer has been tested on a clean computer, and it is not signed.
- Chat on "Claude (my login)" does not fall back when offline.
- On the local model, chat can promise actions it cannot perform.
- The first local reply took about 18 seconds.
- Course question-to-CLO matching and Syllabus Doctor accuracy are not measured against a teacher's own work.
- Result of the 12 December demo: not recorded.
- Vault search box: typed letters did not appear in the live app on 12 December (VAULT-SEARCH-TYPE); the DevTools console from the live app is needed.
- Files already in the Vault need to be read once so their contents can be searched. This touches real data, so it waits for a test on a copy first.

---

*Updated 14 December 2026 from the commits of 12 December (`8216b6e`, `dfd011b`) and their BUGLOG entries. Sources: git history, `.claude/BUGLOG.md`, `ROADMAP.md`, `STATUS.md`, `docs/HANDOVER-2026-12-11.md`, `docs/ROADMAP-DEC26.md` and GitHub issues #1 to #7, including the copies on the unmerged branches. The app was not run and tests were not re-run for this report.*
