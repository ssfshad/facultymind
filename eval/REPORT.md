# FacultyMind eval report

Commit: `8a31e24` (+ uncommitted changes) · Run: 2026-11-10T21:01:33.260Z

| Component | Metric | Result | Target | n | Status |
|---|---|---|---|---|---|
| ShadSync attainment math | checks matching hand-computed reference (±0.1%) | 100.0% | 100.0% | 63 checks | PASS |
| Question extraction (synthetic papers) | questions correctly split (id + text; spurious extras count against) | 99.2% | 98.0% | 126 questions (test) | PASS |

## Details

### ShadSync attainment math
8 cases; deterministic, no dev/test split needed

No failures.

### Question extraction (synthetic papers)
test 125/126 correct, 0 spurious; dev 268/270, 0 spurious = 99.3%

Failures:
- [dev] paper-12: missed Q3(b) ("Differentiate between compile …"); Q3(c) ("Implement a stack using an arr…"); 0 spurious (got Q1, Q2, Q3(a), Q4(a), Q4(b), Q4(c), Q5)

## Not yet measured

- Marks-sheet import (no importer exists yet), Bloom's level, question→CLO map, Syllabus Doctor gaps, gap explanations, intent router: see ROADMAP Day 4.
