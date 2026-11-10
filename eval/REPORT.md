# FacultyMind eval report

Commit: `46b9922` (+ uncommitted changes) · Run: 2026-11-10T22:30:07.404Z

| Component | Metric | Result | Target | n | Status |
|---|---|---|---|---|---|
| ShadSync attainment math | checks matching hand-computed reference (±0.1%) | 100.0% | 100.0% | 63 checks | PASS |
| Marks-sheet import (cell-exact) | cells (marks, blanks, column maxima) identical after import | 100.0% | 100.0% | 858 cells | PASS |
| Question extraction (synthetic papers) | questions correctly split (id + text; spurious extras count against) | 99.2% | 98.0% | 126 questions (test) | PASS |

## Details

### ShadSync attainment math
8 cases; deterministic, no dev/test split needed

No failures.

### Marks-sheet import (cell-exact)
6 synthetic sheets (.xls and .xlsx; 1-9 columns; with/without CO, PO, Bloom rows; USN/ID/Roll headers; blanks; summary rows)

No failures.

### Question extraction (synthetic papers)
test 125/126 correct, 0 spurious; dev 268/270, 0 spurious = 99.3%

Failures:
- [dev] paper-12: missed Q3(b) ("Differentiate between compile …"); Q3(c) ("Implement a stack using an arr…"); 0 spurious (got Q1, Q2, Q3(a), Q4(a), Q4(b), Q4(c), Q5)

## Not yet measured

- Bloom's level, question→CLO map, Syllabus Doctor gaps, gap explanations, intent router: see ROADMAP Day 4.
