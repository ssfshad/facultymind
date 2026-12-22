# FacultyMind — Known Limitations (1.0.0-rc1, 2026-12-22)

Honest list for the deck, the pilot teachers and the judges. Sources: `.claude/BUGLOG.md`, `eval/REPORT.md`, `docs/ROADMAP-DEC26.md`.

## Accuracy (measured)
- **Bloom's level, rule engine: 85.4%** exact on the synthetic test split (n=41), target 90%. On real exam questions the recorded figure is 67.7% (Nov 28). No teacher-labelled set exists yet, so "90%" is not claimed. The teacher can correct a level in one click.
- Question→CLO mapping and Syllabus Doctor are not measured against a teacher's own map.
- **BUG-SY2:** Syllabus Doctor can report a CO as aligned when no week covers it (e.g. "design patterns").
- ShadSync maths 100% (n=63), marks import 100% cell-exact (n=858), question extraction 99.2% (n=126) — all on seeded/synthetic data.

## Speed and hardware
- Hero flow ≈ 50.6 s warm and ≈ 108 s including model load on an 8 GB laptop (measured Dec 6). Most of it is the weak-CLO explanation on the local model. Under 60 s only with the model already loaded and other apps closed.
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
