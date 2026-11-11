# FacultyMind eval report

Commit: `e862d98` (+ uncommitted changes) · Run: 2026-11-11T03:55:24.239Z

| Component | Metric | Result | Target | n | Status |
|---|---|---|---|---|---|
| ShadSync attainment math _(last run 2026-11-11 on c9bd05d (+ uncommitted changes))_ | checks matching hand-computed reference (±0.1%) | 100.0% | 100.0% | 63 checks | PASS |
| Marks-sheet import (cell-exact) _(last run 2026-11-11 on c9bd05d (+ uncommitted changes))_ | cells (marks, blanks, column maxima) identical after import | 100.0% | 100.0% | 858 cells | PASS |
| Question extraction (synthetic papers) _(last run 2026-11-11 on c9bd05d (+ uncommitted changes))_ | questions correctly split (id + text; spurious extras count against) | 99.2% | 98.0% | 126 questions (test) | PASS |
| Intent router (rules + local model) | agreement with intended intent (ambiguous excluded) | 99.1% | 90.0% | 328 commands (test) | PASS |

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

### Intent router (rules + local model)
TEST: model only 81.4%; rules decide 316/328 = 96.3% (256/328 = 78.0% instant, the rest with the model filling details) with precision 316/316 = 100.0%; combined 325/328 = 99.1%; by tag: clean 163/163, typo 79/81, banglish 83/84. DEV: model-only baseline: test split only; rules decide 717/765 = 93.7% (585/765 = 76.5% instant, the rest with the model filling details) with precision 717/717 = 100.0%; combined 757/765 = 99.0%; by tag: clean 360/361, typo 218/225, banglish 179/179. The 100 hand-written natural commands (all splits): combined 38/38 = 100.0%, model only 34/38 = 89.5%. 7 ambiguous not scored. Median latency 0 ms combined vs 2441 ms model-only.

Failures:
- [dev][LLM] "brig up the DIU portal" (typo): expected PORTAL_OPEN, got DIU_PORTAL_NAV
- [dev][LLM] "can you help me uderstand Ohm's law" (typo): expected GENERAL_CHAT, got MEMORY_STATUS
- [dev][LLM] "wrte a short poem about lab server" (typo): expected GENERAL_CHAT, got VAULT_SAVE
- [dev][LLM] "wrte a short poem about wifi" (typo): expected GENERAL_CHAT, got MEMORY_STATUS
- [dev][LLM] "brng up the DIU portal" (typo): expected PORTAL_OPEN, got DIU_PORTAL_NAV
- [dev][LLM] "what did I save about machine learning" (clean): expected VAULT_SEARCH, got MEMORY_STATUS
- [dev][LLM] "strt the BLC portal" (typo): expected PORTAL_OPEN, got DIU_PORTAL_NAV
- [dev][LLM] "Who failled ICE205 in the portal results?" (typo): expected DIU_PORTAL_QUERY, got SHADSYNC_QUERY

## Not yet measured

- Bloom's level, question→CLO map, Syllabus Doctor gaps, gap explanations: see ROADMAP Day 4.
