# FacultyMind eval report

Commit: `a9a1c2a` (+ uncommitted changes) · Run: 2026-12-25T11:25:25.369Z

| Component | Metric | Result | Target | n | Status |
|---|---|---|---|---|---|
| ShadSync attainment math | checks matching hand-computed reference (±0.1%) | 100.0% | 100.0% | 63 checks | PASS |
| Marks-sheet import (cell-exact) | cells (marks, blanks, column maxima) identical after import | 100.0% | 100.0% | 858 cells | PASS |
| Question extraction (synthetic papers) | questions correctly split (id + text; spurious extras count against) | 100.0% | 98.0% | 126 questions (test) | PASS |
| Bloom's level per question (rule engine) | exact level agreement (test split, unambiguous items) | 85.4% | 90.0% | 41 questions (test) | FAIL |
| Bloom's level, hybrid (rules high-conf + local model) _(last run 2026-11-27 on 4523666 (+ uncommitted changes))_ | exact level agreement (test split, unambiguous items) | 85.4% | 90.0% | 41 questions (test) | FAIL |
| Syllabus Doctor gaps (invented course profiles) | gap precision AND recall (test split; lowest of P and R over manual and raw-text inputs) | 88.2% | 90.0% | 16 labelled gaps (test, 12 profiles) | FAIL |
| Intent router (rules + local model) _(last run 2026-11-11 on e862d98 (+ uncommitted changes))_ | agreement with intended intent (ambiguous excluded) | 99.1% | 90.0% | 328 commands (test) | PASS |

## Details

### ShadSync attainment math
8 cases; deterministic, no dev/test split needed

No failures.

### Marks-sheet import (cell-exact)
6 synthetic sheets (.xls and .xlsx; 1-9 columns; with/without CO, PO, Bloom rows; USN/ID/Roll headers; blanks; summary rows)

No failures.

### Question extraction (synthetic papers)
test 126/126 correct, 0 spurious; dev 270/270, 0 spurious = 100.0%. Upload path (ingestAndMap, rules only): test 126/126 correct, 0 spurious = 100.0%, max marks right on 18/18 papers (126/126 questions); dev 270/270, 0 spurious = 100.0%, max marks right on 42/42 papers (270/270 questions)

No failures.

### Bloom's level per question (rule engine)
test: exact 35/41, ±1 87.8%; ambiguous 4/4 in the defensible set; non-measurable refused 4/4; sent to review 10.2%; accuracy by confidence: high 18/18, medium 17/22, low 0/1. dev: exact 103/104 (99.0%), ±1 99.0%, refused 4/4. Author-labelled data shares an author with the mapper: expect real teacher phrasing to score lower.

Failures:
- [dev] b093 expected C4 got C6 (high, verbs=organize) [author]: Organize the given case study data into a table that exposes the relationship be

### Bloom's level, hybrid (rules high-conf + local model)
test: hybrid as shipped 35/41 (85.4%) vs rules alone 35/41 vs model alone (verbose) 34/41. Medium-confidence items: model 17/20, rules 15/20 (bar for 90%: the model must get 2 of the 0 routed items right; got 0). Routed to the model: 0/41; rules-right → model-wrong 0, rules-wrong → model-right 0. Batched 4/call on routed items: 0/0 right. Ambiguous 4/4. Malformed JSON (strict JSON.parse fails, as in blooms-engine.js): 0/154 single-question answers; levels recovered by reading "bloom_level" in order. dev: hybrid 103/104 (99.0%), rules 103, model 91. latency (qwen2.5:3b-instruct, fresh calls only): 1 question/call median 7.9 s (n=154); a 10-question paper routes ~0 → ~0 s sequential. App request (lean prompt, engine.leanRequest): routed test 0/0, dev 0/0; malformed JSON 0/0; all lean answers from cache. Comparison: hybrid with the verbose prompt 35/41. 

Failures:
- [dev] b093 expected C4 got C6 (rules; rules said C6/high): Organize the given case study data into a table that exposes the relationship be

### Syllabus Doctor gaps (invented course profiles)
TEST manual: precision 88.2% (15/17), recall 93.8% (15/16) [NOT_COVERED P 10/12 R 10/10; NON_MEASURABLE P 3/3 R 3/3; WRONG_LEVEL P 2/2 R 2/3; NOT_COVERED said firmly 7 right of 7, said as "please check" 3 right of 5]; outcomes exactly right 57/59, not evaluated 0, not extracted 0, extra 0, crashed 0, week count exact 12/12. TEST raw text, no model: precision 88.2% (15/17), recall 93.8% (15/16) [NOT_COVERED P 10/12 R 10/10; NON_MEASURABLE P 3/3 R 3/3; WRONG_LEVEL P 2/2 R 2/3; NOT_COVERED said firmly 7 right of 7, said as "please check" 3 right of 5]; outcomes exactly right 57/59, not evaluated 0, not extracted 0, extra 0, crashed 0, week count exact 12/12. dev manual: precision 97.1% (33/34), recall 82.5% (33/40) [NOT_COVERED P 20/21 R 20/23; NON_MEASURABLE P 8/8 R 8/8; WRONG_LEVEL P 5/5 R 5/9; NOT_COVERED said firmly 8 right of 9, said as "please check" 12 right of 12]; outcomes exactly right 134/142, not evaluated 1, not extracted 0, extra 0, crashed 0, week count exact 28/28. dev raw text: precision 97.1% (33/34), recall 82.5% (33/40) [NOT_COVERED P 20/21 R 20/23; NON_MEASURABLE P 8/8 R 8/8; WRONG_LEVEL P 5/5 R 5/9; NOT_COVERED said firmly 8 right of 9, said as "please check" 12 right of 12]; outcomes exactly right 134/142, not evaluated 1, not extracted 0, extra 0, crashed 0, week count exact 28/28. Ambiguous labels left out (3): sp07 CO6 NOT_COVERED (predicted: no); sp19 CO1 NOT_COVERED (predicted: no); sp30 CO6 NOT_COVERED (predicted: no). 40 invented profiles (computing, electronics, mathematics, business, language) written by the engine's author: real course profiles will score lower.

Failures:
- [dev manual] sp01 CO5 want [WRONG_LEVEL] got [-]  :: List the operations of stacks and queues.
- [dev manual] sp04 CLO2 want [WRONG_LEVEL] got [-]  :: State the classes of IPv4 addresses.
- [dev manual] sp15 CO2 want [NON_MEASURABLE,NOT_COVERED] got [NON_MEASURABLE]  :: Students will appreciate the role of communication engineers in societ
- [dev manual] sp17 CO4 want [NOT_COVERED] got [-]  :: Analyze induction motor performance using the equivalent circuit.
- [dev manual] sp21 CO1 want [WRONG_LEVEL] got [NOT_COVERED]  :: Recall the definitions of mean, median and mode.
- [dev manual] sp28 CO3 want [NON_MEASURABLE,NOT_COVERED] got [NON_MEASURABLE]  :: Develop an understanding of intercultural communication.
- [dev manual] sp30 CO6 want [-] got [-] not evaluated (It names no subject that could be looked for in the weekly plan; rewrite it around what is taught.) :: Apply the concepts learned to solve problems.
- [dev manual] sp31 CO2 want [WRONG_LEVEL] got [-]  :: List the parts of an argumentative essay.
- [dev raw] sp01 CO5 want [WRONG_LEVEL] got [-]  :: List the operations of stacks and queues.
- [dev raw] sp04 CLO2 want [WRONG_LEVEL] got [-]  :: State the classes of IPv4 addresses.
- [dev raw] sp15 CO2 want [NON_MEASURABLE,NOT_COVERED] got [NON_MEASURABLE]  :: Students will appreciate the role of communication engineers in societ
- [dev raw] sp17 CO4 want [NOT_COVERED] got [-]  :: Analyze induction motor performance using the equivalent circuit.
- [dev raw] sp21 CO1 want [WRONG_LEVEL] got [NOT_COVERED]  :: Recall the definitions of mean, median and mode.
- [dev raw] sp28 CO3 want [NON_MEASURABLE,NOT_COVERED] got [NON_MEASURABLE]  :: Develop an understanding of intercultural communication.
- [dev raw] sp30 CO6 want [-] got [-] not evaluated (It names no subject that could be looked for in the weekly plan; rewrite it around what is taught.) :: Apply the concepts learned to solve problems.
- [dev raw] sp31 CO2 want [WRONG_LEVEL] got [-]  :: List the parts of an argumentative essay.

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
