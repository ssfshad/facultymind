# FacultyMind - Business Requirements Document (BRD)

## 1. Document control

| Field | Value |
|---|---|
| Document | Business Requirements Document (BRD) |
| Product | FacultyMind (Windows desktop app, Electron), with ShadSync (OBE engine) and DASH (built-in assistant) |
| Version | 1.0 |
| Date | 2026-12-09 |
| Owner | Shad (solo developer, Daffodil International University, Bangladesh) |
| Status | Draft for the Dec 12 2026 project presentation |
| Companion document | Functional Requirements Document (docs/FRD.md). BR-xx IDs are shared between the two. |
| Sources | .claude/CLAUDE.md, ROADMAP.md, STATUS.md, QUALITY.md, BENCHMARKS.md, .claude/DECISIONS.md, .claude/SECURITY.md, .claude/ARCHITECTURE.md, eval/MODEL-COMPARISON.md, docs/DEMO-SCRIPT.md, docs/proposal_text.txt |

Status labels used in this document: **Built & verified live** (seen working in the real app), **Built, not yet verified live** (code and automated tests exist, no live run yet), **Partial**, **Planned**.

## 2. Executive summary

University faculty in Bangladesh lose days of every semester to administrative work. The heaviest part is outcome-based education (OBE) reporting for BAETE accreditation: classifying every exam question by Bloom's level, mapping questions to Course Learning Outcomes (CLOs), computing CLO/CO/PO attainment for every student, finding the gaps and writing them up.

FacultyMind is a downloadable Windows application that does this work on the teacher's own laptop. Its core is the ShadSync OBE engine. Pitch: **"Accreditation work that takes days, done in minutes. The whole accreditation flow runs offline."**

The hero flow is: question paper + marks sheet -> Bloom's level per question -> question-to-CLO map -> CLO/CO/PO attainment -> gaps -> AI explanation of why each CLO is weak and what to change -> BAETE-ready PDF. The target is under 60 seconds, fully offline, using a local model through Ollama.

Around this core, FacultyMind has grown into a whole-day assistant for faculty. DASH, its built-in voice and screen assistant, adds push-to-talk commands, dictation into any app, computer control, email triage and replies, file handling, and a personal vault. Email, Vault and portal access are core features, not hidden.

Current state: the hero flow runs end to end in the app (about 18 s machine time on the dev machine, 50.6 s on an 8 GB test laptop with other apps open). About 974 automated tests pass (0 failing, 10 known-bug "todo" tests). No teacher has used FacultyMind yet. The first faculty pilot starts after the Dec 12 presentation, ahead of the Dec 26 International AI Builders Congress at DIU.

## 3. Problem statement and business context

**Faculty admin burden.** A lecturer's week includes email, scheduling, notes, links, files and portal logins, spread over several tools. Each is small; together they take hours.

**OBE accreditation workload.** BAETE accreditation requires evidence that each course's outcomes are measured. For each course a teacher must:

1. Check every exam question for its Bloom's level and its CLO.
2. Compute attainment per CLO, CO and PO from per-student marks.
3. Identify weak outcomes and write what will change.
4. Assemble this into an accreditation file.

Done by hand in spreadsheets this takes days per course, is error-prone, and is repeated every semester (the project proposal describes it as the larger of the two problem areas).

**Privacy.** Marks sheets contain student names, IDs and grades. Sending these to a cloud AI service is a privacy and institutional-trust risk. Many teachers also have ordinary laptops with limited RAM and unreliable connectivity.

**Opportunity.** Small local language models can now classify questions and write explanations on an 8 GB laptop. Rules and code do the arithmetic. A tool that is local-first, explains its output and asks before acting can be trusted with academic data.

## 4. Objectives and success metrics

| # | Objective | Metric | Target | Current figure (from repo) |
|---|---|---|---|---|
| O1 | Fast accreditation flow | Hero flow end to end, offline | < 60 s | About 18 s on the dev machine (qwen2.5:3b, 2026-11-27); 50.6 s flow on an 8 GB laptop with Chrome and Word open (2026-12-06), plus 57 s model load; about 28 s measured on a real-teacher profile copy (demo script). |
| O2 | Accurate Bloom's levels | Exact agreement with teacher labels | >= 90% (QUALITY.md) | Synthetic held-out test: 85.4% rules only, 85.4% with local model (qwen2.5:3b) for uncertain items (n = 41, same-author data; the earlier 95.1% was gemma4:e2b in November, superseded). On 257 real past questions: 67.7% exact, 79.8% within one level, against a Claude-made answer key (one non-blind rater). **Not at target. Do not claim 90%.** |
| O3 | Correct attainment maths | Match hand-computed reference | 100% | 100% (63 checks); marks import 100% cell-exact on 858 cells. |
| O4 | Zero student data leaving the device | Student identifiers sent to cloud AI | 0 | Enforced in code: redactor on every cloud call, student-data tasks run on the local model only or are refused. Cloud audio (WhisperFlow) is the one path that cannot be redacted. |
| O5 | Works on 8 GB laptops | Full flow without swapping | No paging | Not met yet: on the test laptop RAM hits near 0 GB free and Windows pages. Model load and explanation are the slow parts (see section 9). |
| O6 | Real-user validation | Teachers using it; time saved per task | To be measured in pilot | No teacher has used it yet. |
| O7 | Reliability | Automated tests | 0 failing | About 974 pass, 0 fail, 10 todo (known bugs). |

## 5. Scope

**In scope (now)**

- ShadSync OBE engine: marks import (.xls/.xlsx CIA sheets), CLO/CO/PO attainment, BAETE PDF with ShadSync branding.
- Bloom's engine: question paper upload (PDF, Word, photo with OCR), level per question with confidence, question-to-CLO mapping, Syllabus Doctor.
- AI explanation of weak CLOs, fact-checked against the data, with a code-written fallback.
- Local-first AI through Ollama; optional cloud models (Claude, GPT-4o, Gemini, OpenRouter) that never receive student identifiers.
- DASH: push-to-talk (Ctrl+Alt), dictation into any app (Ctrl+Win), computer control ("Hands"), voice and typed commands for all of FacultyMind.
- Email (Gmail): filters, search, open-from-sender, reply drafts with Send / Edit / Discard, send; optional encrypted email memory (off by default).
- Vault (notes, links, files, passwords; search) and file operations with approval and undo.
- Schedule and lesson tracking; reminders; DIU portal and BLC access (portal screens are a demo stand-in behind an interface).
- PIN lock, encrypted student identifiers, Windows installer.

**Out of scope (this phase)**

- macOS build, web or mobile versions (ADR-001 defers them).
- Real DIU portal integration (the local portal screens are a stand-in).
- Other accreditation bodies; multi-university administration.
- New features beyond the hero flow and the current DASH set before the Dec 26 event.
- The `emailbridge-main/` folder (not touched this sprint).

**Future**

- Fine-tuned local model for Bloom's and intent (after hand-labelling 50 real questions).
- Free-model tier between Claude and Gemini (after the MVP).
- Real portal integration, department-level reporting, other accreditation frameworks (section 10).

## 6. Stakeholders and users

| Persona | Needs | Main business requirements |
|---|---|---|
| **Lecturer / course teacher** (primary user; the person DASH speaks to is Shihan Fardin) | Produce attainment and explanations quickly; handle email, notes, files hands-free; keep student data safe | BR-01 to BR-08 |
| **Course coordinator / OBE committee member** | Consistent CLO mapping and Bloom's levels across sections; accreditation-ready evidence | BR-01, BR-02, BR-09 |
| **Department head** | Evidence of outcome coverage; confidence that student data is handled responsibly; licensing decision | BR-02, BR-09, BR-10 |
| **IT administrator** | Simple install, no cloud dependency, clear data location, no open ports | BR-03, BR-09 |
| **Owner / developer (Shad)** | Stable demo, measurable pilot results, a commercial path | BR-10 |
| **Judges and DIU (co-organiser of the Dec 26 event)** | AI-native, secure, responsible, enterprise-ready, real-user validation, commercial viability | BR-02, BR-09, BR-10 |
| **Students (indirect)** | Their names, IDs and marks are protected | BR-02 |

## 7. Business requirements

### BR-01 Cut OBE/BAETE accreditation work from days to minutes
- **Description:** The hero flow turns a question paper and marks sheet into Bloom's levels, a question-to-CLO map, CLO/CO/PO attainment, gap analysis, an AI explanation of each weak CLO and a BAETE PDF, in under 60 seconds, offline.
- **Rationale:** This is the core pain point and the pitch.
- **Priority:** Must
- **Success measure:** Hero flow < 60 s on an 8 GB laptop; Bloom's >= 90% on teacher labels; attainment maths 100%; explanations 100% fact-checked; teacher-reported time saved (to be measured in pilot).
- **Current status:** **Built & verified live** for the flow itself (VERIFIED on demo files, scratch profile, 2026-11-27; 50.6 s on the 8 GB laptop test). **Partial** for accuracy: Bloom's is 67.7% exact on 257 real questions, below the 90% target. Photo OCR of real phone photos is weaker (best 64% end to end).

### BR-02 Student data privacy
- **Description:** Student data stays on the laptop. Names, IDs and enrollment numbers are encrypted at rest (AES-256-GCM, per-install key in Windows Credential Manager) and anonymised before any AI call. Cloud AI is optional and never receives student identifiers; student-data tasks run on the local model or are refused. Mail containing a real student ID or name stays on the local model; ordinary mail may use Claude (Shad, 2026-12-09).
- **Rationale:** Trust and institutional compliance; a judging criterion ("secure, responsible").
- **Priority:** Must
- **Success measure:** Zero student identifiers in any outbound cloud request (checked by a cloud-call scan test); no student data in git; no plaintext identifiers in database files.
- **Current status:** **Built & verified live** for storage encryption (real database migrated and verified, counts unchanged) and the redactor. **Open items:** WhisperFlow audio cannot be redacted; DASH's own Claude calls skip the PII guard (noted by Shad as a later item); SQLCipher whole-file encryption is still blocked (BUG-002), so encryption is per-field instead.

### BR-03 Works offline on an ordinary 8 GB Windows laptop
- **Description:** The core flow runs without internet using a local model via Ollama. Default model qwen2.5:3b-instruct (about 2.1 GB RAM loaded), chosen for 8 GB laptops; gemma4:e2b (about 4.6 GB) is selectable in Settings for 16 GB machines.
- **Rationale:** Faculty laptops are modest and connectivity is unreliable.
- **Priority:** Must
- **Success measure:** Full flow < 60 s with no swapping on an 8 GB laptop with Chrome and Word open.
- **Current status:** **Partial.** The 8 GB test laptop (2026-12-06) ran the flow in 50.6 s with qwen2.5:3b, but free RAM fell to 0.09 GB and Windows paged, and model load took 57 s. Gemma failed the no-swap rule. ROADMAP therefore keeps qwen as the 8 GB default. Planned fixes: load the model in the background at app start, shorter explanation output, progress messages.

### BR-04 Hands-free daily assistant (DASH)
- **Description:** Push-to-talk (Ctrl+Alt), dictation into any app (Ctrl+Win), and computer control ("Hands"): open apps and sites, bring windows to the front, copy a link. DASH is always presented as part of FacultyMind.
- **Rationale:** Lets a teacher run the whole day by voice and differentiates the product ("AI-native").
- **Priority:** Should
- **Success measure:** Command success rate and daily use in pilot (to be measured in pilot).
- **Current status:** **Built, not yet verified live** for the Dec 9 fixes (window front-focus, dictation double-typing fix, identity block, email focus). Earlier voice and overlay work was live-tested on Dec 7-8. Pending live test: mic test, dictation in a chat box (lines typed once), "bring up Chrome", name pronunciation. The Guide/pointing feature is switched off (code kept).

### BR-05 Reduce email workload
- **Description:** Gmail triage by sentence ("only student mails today", "no advertisements today"), search ("the email from the dean this week"), open-from-sender, reply drafts with Send / Edit by voice / Discard, send only after a draft is pending. Optional encrypted email memory (sender priorities, reply style), OFF by default.
- **Rationale:** Email is the largest daily time sink after accreditation work.
- **Priority:** Should (Email is core and never hidden)
- **Success measure:** Minutes spent on email per day before and after (to be measured in pilot); no email sent without explicit user approval.
- **Current status:** **Built, not yet verified live.** Unit-tested with fake Gmail (EMAIL-FILTER, EMAIL-SEARCH, EMAIL-REPLY, EMAIL-FOCUS). The Gmail sign-in expired and must be reconnected with the gmail.send scope before live testing. Email memory migration was tested on a copy of the real database (34 to 40 tables, no row counts changed).

### BR-06 Personal knowledge: vault and file handling
- **Description:** Vault stores notes, links, files and passwords encrypted, with search. File operations: create folder or file, save an email attachment to a named folder, each with an approval card and undo. "Save this link in the vault" reads the clipboard.
- **Rationale:** Replaces scattered bookmarks, notes and downloads.
- **Priority:** Should
- **Success measure:** Items saved and retrieved per week in pilot; zero unapproved file writes.
- **Current status:** **Built, not yet verified live** for FILE-OPS and VAULT-CLIP (unit-tested with temp folders). The vault screen itself was clicked through on the Dec 7 sweep.

### BR-07 Teaching schedule and lesson tracking
- **Description:** Add and delete classes by chat, log lessons, reminders that fire, OS notifications.
- **Rationale:** Keeps the teaching day in one place.
- **Priority:** Could
- **Success measure:** Reminders delivered on time; lesson log used in pilot.
- **Current status:** **Built & verified live** on the scratch profile (DASH by chat, 2026-12-07; SCH3 fixed in the sweep).

### BR-08 University portal access
- **Description:** Open the DIU Teachers Portal and BLC inside FacultyMind. The local DIU portal screens are a demo stand-in kept behind an interface so a real portal connection can replace them.
- **Rationale:** Avoids leaving the app during a working session.
- **Priority:** Could
- **Success measure:** Portal opens and stays logged in; real integration agreed with DIU after the pilot.
- **Current status:** **Partial.** Quick Portal and the DIU Teachers Portal screens are always shown and clicked through (Dec 7 sweep). The DIU data is a stand-in, not a live connection. The legacy marks table that the portal reads does not include marks imported from CIA sheets.

### BR-09 Enterprise-ready and responsible AI
- **Description:** Security (PIN lock, encrypted data, keys in the Windows Credential Manager, sandboxed window, DevTools off in packaged builds); a Windows installer; human approval before actions (approval cards, undo, send only on explicit confirmation); explainable outputs (confidence on every Bloom's level, "please confirm" on low confidence, explanations fact-checked against data); logs without content (email logs are content-free).
- **Rationale:** Judges value "secure, responsible, enterprise-ready"; departments will not adopt without it.
- **Priority:** Must
- **Success measure:** Security checklist (.claude/SECURITY.md) passes; clean-PC install works; no action runs without approval; 100% of cited numbers in explanations exist in the data.
- **Current status:** **Partial.** Many items built and tested (S1-S7, A3, S6 IPC lock, signed installer path, packaging check). Not done: the clean-machine install test of the newest installer (Sprint 3 item 3.20); the full security checklist has not been re-run this sprint; the Opus QA security review of the DASH webview and shortcuts was stopped and is still open.

### BR-10 Validation and commercialisation
- **Description:** Run a faculty pilot, measure time saved, and define a licensing path.
- **Rationale:** No teacher has used FacultyMind yet; judges value real users and commercial viability.
- **Priority:** Must
- **Success measure:** At least one real faculty member completes a course cycle; time per task measured before and after; at least one department licence conversation (figures to be measured in pilot).
- **Current status:** **Planned.** The first pilot user starts after Dec 12. Teacher QnA and course outlines are still pending. The commercial model is proposed (section 11), not validated.

## 8. Constraints and assumptions

**Constraints**

- 8 GB RAM target laptop, often no usable GPU; Windows and Electron already use 3-4 GB. The app is about 1.3 GB working set on the dev machine, plus the model.
- Offline operation for the core flow; first-run downloads (embedding model 23 MB, OCR data 5 MB, voice models such as Parakeet 490 MB) need internet once. Pre-download them on the demo laptop.
- Solo developer; fixed dates (Dec 12, Dec 13, Dec 26).
- Student data is never committed to git; tests and benchmarks use seeded demo data only.
- BAETE criteria define what attainment evidence must show; FacultyMind supports the reporting and does not decide compliance.
- DASH must always appear as part of FacultyMind.

**Assumptions**

- Teachers can supply the question paper (PDF with text layer, Word, or photo) and a marks sheet in the supported CIA layout.
- Ollama and the local model can be installed or bundled on the target laptop.
- Teachers accept confirming low-confidence Bloom's and CLO suggestions.
- Gmail OAuth consent can be granted by each user.

## 9. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| No real users yet | Claims of usefulness unproven | Pilot with one faculty member after Dec 12; measure time per task; report only measured figures |
| Bloom's accuracy 67.7% on real questions, below the 90% target | Wrong levels in accreditation files | Confidence flags and one-click correction; hand-label 50 real questions and fine-tune after the MVP; never claim 90% |
| 8 GB RAM pressure (paging, 57-170 s model load) | Misses the < 60 s target in real conditions | qwen2.5:3b as 8 GB default; background model load at start; shorter explanation; user-facing progress messages; ask the teacher to close heavy apps |
| Local model explanation quality | Wrong or invented numbers | Code computes the weak CLOs; every number checked; code-written fallback text |
| Gmail OAuth (sign-in expired, send scope needed) | Email features unusable in demo | Reconnect and live-test before Dec 12; keep a demo profile |
| Demo stability (live voice, global shortcuts, hands sidecar) | Failure on stage | Rehearse; backup recording; offline fallbacks; restart app fully before demo; keep a stable seeded dataset |
| Cloud/PII leakage via a missed code path | Breaks the core promise | Cloud-call scan test; redactor fails closed; close the open DASH-Claude PII-guard item |
| Scope creep | Late, unstable build | Hero flow first; no new features outside it before Dec 26; Labs items frozen |
| Dependence on a single developer | Delivery risk | Briefs and state notes kept in repo; capstone team members available for documentation |

## 10. Roadmap

| Phase | Date | Goal |
|---|---|---|
| Live test | Before Dec 12 | Reconnect Gmail; live-test email, vault, file, mic, dictation, "bring up Chrome"; fix what fails |
| Project presentation | Dec 12 2026 | Show the hero flow offline plus DASH; honest numbers |
| MVP | Dec 13 2026 | Stable build on the laptop; clean-PC install test |
| Pilot | After Dec 12 | First real faculty member uses it; measure time saved per task and errors |
| Competition | Dec 26 2026 | International AI Builders Congress at DIU: 5-minute demo and Q&A (draft script in docs/DEMO-SCRIPT.md); replace "no pilot yet" with real figures |
| 12-month vision | 2027 | Voice-first faculty copilot; real DIU portal integration; a full semester cycle (outline, lessons, assessments, attainment, report); multiple universities; other accreditation bodies |

Near-term engineering backlog (from ROADMAP): background model load, shorter explanations, Bloom's fine-tune, free-model tier, mic-start race fix.

## 11. Commercial model (proposed, not validated)

| Tier | What it includes | Notes |
|---|---|---|
| Free local tier | Local models only: ShadSync, Bloom's, vault, schedule, offline | Drives adoption; no per-use cost |
| Paid cloud reasoning | Optional Claude or other cloud models for non-student tasks (drafting, summaries) | Never receives student identifiers |
| Department licence | Per-department licence, sold around the accreditation season (the buying moment per the demo script) | Pilot departments at DIU first |
| University licence | Multi-department deployment, admin support | After pilot evidence |
| Later | Other universities and accreditation bodies | Needs framework adapters |

Pricing figures: to be set after the pilot. Value claim to test: time saved per course and per accreditation cycle (to be measured in pilot).

## 12. Glossary

| Term | Meaning |
|---|---|
| OBE | Outcome-Based Education: teaching and assessment organised around stated learning outcomes |
| BAETE | Board of Accreditation for Engineering and Technical Education (Bangladesh) |
| CLO | Course Learning Outcome |
| CO | Course Outcome (used alongside CLO in marks sheets) |
| PO | Programme Outcome |
| Bloom's taxonomy | Classification of cognitive levels (remember, understand, apply, analyse, evaluate, create); used to label exam questions |
| ShadSync | FacultyMind's OBE engine: attainment calculations and BAETE reports |
| DASH | FacultyMind's built-in voice and screen assistant (push-to-talk, dictation, computer control, email and file actions) |
| Hands | DASH's computer-control layer (open apps and sites, focus windows) |
| Ollama | Local runtime that runs language models on the user's own computer |
| Syllabus Doctor | Checks a syllabus mapping for gaps |
| Vault | Encrypted local store for notes, links, files and passwords |
| PII guard / redactor | Code that replaces student names and IDs with placeholders before any cloud call |
