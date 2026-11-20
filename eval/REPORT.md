# FacultyMind eval report

Commit: `ff37b62` (+ uncommitted changes) · Run: 2026-11-20T23:36:35.830Z

| Component | Metric | Result | Target | n | Status |
|---|---|---|---|---|---|
| ShadSync attainment math _(last run 2026-11-11 on c9bd05d (+ uncommitted changes))_ | checks matching hand-computed reference (±0.1%) | 100.0% | 100.0% | 63 checks | PASS |
| Marks-sheet import (cell-exact) _(last run 2026-11-11 on c9bd05d (+ uncommitted changes))_ | cells (marks, blanks, column maxima) identical after import | 100.0% | 100.0% | 858 cells | PASS |
| Question extraction (synthetic papers) _(last run 2026-11-11 on c9bd05d (+ uncommitted changes))_ | questions correctly split (id + text; spurious extras count against) | 99.2% | 98.0% | 126 questions (test) | PASS |
| Bloom's level per question (rule engine) _(last run 2026-11-20 on 0837807 (+ uncommitted changes))_ | exact level agreement (test split, unambiguous items) | 85.4% | 90.0% | 41 questions (test) | FAIL |
| Bloom's level, hybrid (rules high-conf + local model) | exact level agreement (test split, unambiguous items) | 95.1% | 90.0% | 41 questions (test) | PASS |
| Intent router (rules + local model) _(last run 2026-11-11 on e862d98 (+ uncommitted changes))_ | agreement with intended intent (ambiguous excluded) | 99.1% | 90.0% | 328 commands (test) | PASS |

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

### Bloom's level per question (rule engine)
test: exact 35/41, ±1 90.2%; ambiguous 4/4 in the defensible set; non-measurable refused 4/4; sent to review 8.2%; accuracy by confidence: high 20/21, medium 15/20. dev: exact 103/104 (99.0%), ±1 99.0%, refused 4/4. Author-labelled data shares an author with the mapper: expect real teacher phrasing to score lower.

Failures:
- [dev] b093 expected C4 got C6 (high, verbs=organize) [author]: Organize the given case study data into a table that exposes the relationship be

### Bloom's level, hybrid (rules high-conf + local model)
test: hybrid 39/41 (95.1%) vs rules alone 35/41 vs model alone 39/41. Medium-confidence items: model 19/20, rules 15/20 (bar for 90%: the model must get 17 of the 20 routed items right; got 19). Routed to the model: 20/41; rules-right → model-wrong 1, rules-wrong → model-right 5. Batched 4/call on routed items: 16/20 right. Ambiguous 3/4. Malformed JSON (strict JSON.parse fails, as in blooms-engine.js): 63/154 single-question answers; levels recovered by reading "bloom_level" in order. dev: hybrid 99/104 (95.2%), rules 103, model 99. latency: all answers came from the cache (delete eval/.cache/bloom-llm.json to re-time). LEAN prompt (level + verb only, eval-only): dev routed 45/48 vs verbose 44/48; TEST routed 19/20 vs verbose 19/20, hybrid 39/41 (95.1%); malformed JSON 0/68; median 1.3 s per call (n=20). 

Failures:
- [dev] b003 expected C2 got C6 (model; rules said C2/medium): Describe the ideal architecture for a large-scale Flutter application that inclu
- [dev] b004 expected C2 got C6 (model; rules said C2/medium): In a large-scale Flutter application handling sensitive user information, determ
- [dev] b042 expected C2 got C4 (model; rules said C2/medium): Classify the given list of sensors into analog and digital types.
- [dev] b059 expected C3 got C6 (model; rules said C3/medium): Write a C program to find the largest of three numbers.
- [dev] b093 expected C4 got C6 (rules; rules said C6/high): Organize the given case study data into a table that exposes the relationship be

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
