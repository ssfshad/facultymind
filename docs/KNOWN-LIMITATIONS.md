# FacultyMind — Known Limitations (1.0.0-rc1, 2026-12-22)

Honest list for the deck, the pilot teachers and the judges. Sources: `.claude/BUGLOG.md`, `eval/REPORT.md`, `docs/ROADMAP-DEC26.md`.

## Accuracy (measured)
- **Bloom's level, rule engine: 85.4%** exact on the synthetic test split (n=41), target 90%. On real exam questions the recorded figure is 67.7% (Nov 28). No teacher-labelled set exists yet, so "90%" is not claimed. The teacher can correct a level in one click.
- Question→CLO mapping and Syllabus Doctor are not measured against a teacher's own map.
- **BUG-SY2:** Syllabus Doctor can report a CO as aligned when no week covers it (e.g. "design patterns").
- ShadSync maths 100% (n=63), marks import 100% cell-exact (n=858), question extraction 99.2% (n=126) — all on seeded/synthetic data.

## Speed and hardware
- Hero flow ≈ 50.6 s warm and ≈ 108 s including model load on an 8 GB laptop (measured Dec 6). Most of it is the weak-CLO explanation on the local model. Under 60 s only with the model already loaded.
- Recommended: 16 GB, or 8 GB with the browser and Office closed.

## Offline and DASH
- Offline, DASH plain questions go to Claude and time out after about 45 s; no local fallback yet. Voice commands can be misheard ("show weak CLOs"). On stage: hero flow by clicks.
- Voice and DASH features were mostly tested with fakes plus a few live sessions; many Dec 11–12 fixes were never seen live (see issue #7).
- Open: `VAULT-SEARCH-TYPE` (Vault search box did not show typed letters in one live run, not reproduced); voice paste after copy sometimes fails on Google pages; DASH does not yet ask a clarifying question or offer "teach me".
- Student-word check can force replies to the local model; with Ollama off the reply is a code template.

## Privacy exceptions
See `docs/SECURITY-STATEMENT.md`: DASH cloud calls and Hands screenshots are not redacted; email classifier sends sender and first line; chat mic uses cloud Whisper; marks are not encrypted at rest.

## Platform and setup
- Windows only for 1.0.0-rc1. Installer unsigned (SmartScreen warning).
- Needs Ollama and the `qwen2.5:3b-instruct` model installed separately. Without Ollama, Bloom's falls back to rules and the explanation to code-written text.
- PDF text layer, Word, text files and photo OCR work without the 685 MB converter; scanned or complex PDFs may read worse.
- Gmail sign-in may need reconnecting (7-day token expiry in Testing mode). Email sending needs the `gmail.send` consent.
- The DIU Teachers Portal screens are a demo stand-in, not a live connection.
- Whole-database encryption (SQLCipher) is not available (BUG-002).
- Schedule routine import: "replace my timetable" is ticked by default when classes exist; "remind me at 12 tonight" gives noon; an evening slot "7:30-9:00" is not parsed.

## Validation
- No real-teacher pilot result is recorded in the repository. Validation claims must be limited to what `docs/PILOT-RESULTS.md` will show; none exists yet.

---

# On branch `fable/dec25` (after 1.0.0-rc1; written 2026-12-25; NOT the rehearsed build)

Everything above describes `v1.0.0-rc1`. On `fable/dec25` this is what changed and what is still true.
Details: `docs/PRODUCTION-PLAN.md`; every item: `.claude/BUGLOG.md` ("2026-12-25 onward").

## No longer limitations on this branch
- BUG-SY2: Syllabus Doctor checks every outcome against every week.
- Offline: DASH and the typed chat answer at once (the local model when it runs, otherwise one sentence); neither waits 45 seconds.
- DASH says when it cannot do something and offers "Teach me" and "Add to my list".
- DASH's cloud calls pass the student guard; a screenshot that shows a student record is held back; email classification is local.
- PDF exports go to the real Desktop wherever Windows keeps it.

## Accuracy on this branch (measured 25 Dec, office PC)
- Question extraction 100% (n=126), through upload and paste alike.
- Bloom's level by rules alone: still 85.4% (n=41), target 90%. With Claude checking the questions the rules are unsure of (the default when online): 41 of 41 on the same held-out set (the 23 unsure ones: 23 of 23; rules alone 17). Synthetic questions written by the developer; no teacher-labelled set exists, so nothing is claimed about real papers.
- Syllabus Doctor gaps: 88.2% precision, 93.8% recall on invented profiles (n=16 labelled gaps), target 90%: not met. Findings say how sure they are; the firm ones were right 7 of 7.
- DASH in the real app: 22 of 22 scripted asks right, median 2.9 s (`docs/DASH-BENCH.md`). The asks were chosen by the developer.

## Still true, or new
- **Email has never been run against a real Gmail account on this branch.** All of its tests use a fake Gmail.
- Nothing on this branch has been seen on the demo laptop or with the local model (the office PC has none): the offline answers, the explanation by the model and the local halves of both comparisons are untested there.
- No installer was built from this branch.
- The Bloom's check by Claude sends question text (never marks or names) to the chosen cloud provider when online; see the security statement.
- DASH's screenshot shield judges by the text Windows reports for a window: a record that exists only as pixels (a scanned sheet) is not seen.
- DASH does not yet ask a clarifying question when an ask has two meanings.
- Cc and reply-all, quiet hours for mail alerts and threads are not built.
- Said or typed to DASH's own box, a sentence that only mentions the BAETE report with "print" or "export" in it still starts the export (as in 1.0.0-rc1). Typed into the main chat it does not: there only an order does ("export the BAETE report for ICE301").
- Five button labels on email cards in the chat (Open in Email, the attachment buttons, the vault file button) still carry an emoji: the main process writes them. There is no Settings control for the Bloom's check by Claude (the switch is `FM_BLOOMS_CLOUD_PASS=0`).
- Everything under "Platform and setup" above still holds. Gmail sign-in returns to `http://localhost:3000/oauth2callback` as before (now listened on from this PC only), so a Google client that worked with 1.0.0-rc1 keeps working; when port 3000 is taken it uses a free port, which only a "Desktop app" client accepts.
