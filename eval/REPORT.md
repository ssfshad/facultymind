# FacultyMind eval report

Commit: `557c6b9` (+ uncommitted changes) · Run: 2026-11-10T19:55:38.226Z

| Component | Metric | Result | Target | n | Status |
|---|---|---|---|---|---|
| ShadSync attainment math | checks matching hand-computed reference (±0.1%) | 100.0% | 100.0% | 63 checks | PASS |
| Question extraction (synthetic papers) | questions correctly split (id + text; spurious extras count against) | 90.9% | 98.0% | 99 questions (test) | FAIL |

## Details

### ShadSync attainment math
8 cases; deterministic, no dev/test split needed

No failures.

### Question extraction (synthetic papers)
test 90/99 correct, 0 spurious; dev 134/194, 75 spurious = 49.8%

Failures:
- [dev] paper-06: missed Q1(a) ("Write a Java program to revers…"); Q1(b) ("Analyze the time complexity of…"); Q1(c) ("Summarize the main differences…"); Q2(a) ("Calculate the cutoff frequency…"); Q2(b) ("Design a class hierarchy for a…"); Q3 ("Summarize the main differences…"); Q4 ("Evaluate the suitability of a …"); 11 spurious (got Q1, Q2, Q3, Q4, Q5, Q6, Q7, Q8, Q9, Q10, Q11)
- [dev] paper-12: missed Q2(b) ("Design a class hierarchy for a…"); Q2(c) ("Define encapsulation and expla…"); 0 spurious (got Q1, Q2(a), Q3)
- [dev] paper-13: missed Q1 ("Discuss the advantages of norm…"); Q2 ("Calculate the cutoff frequency…"); Q3 ("Draw the state diagram of a fi…"); Q4 ("Identify the critical path in …"); Q5(a) ("Identify the critical path in …"); Q5(b) ("Draw the state diagram of a fi…"); Q5(c) ("Differentiate between compile …"); 11 spurious (got Q1, Q2, Q3, Q4, Q5, Q6, Q7, Q8, Q9, Q10, Q11)
- [dev] paper-15: missed Q1(b) ("Identify the critical path in …"); Q2(b) ("State Ohm law and write its ma…"); Q4(b) ("Describe the role of the opera…"); Q4(c) ("Compare series and parallel re…"); Q5(b) ("Differentiate between compile …"); 0 spurious (got Q1(a), Q2(a), Q3, Q4(a), Q5(a))
- [dev] paper-17: missed Q1 ("Calculate the cutoff frequency…"); Q2 ("Identify the critical path in …"); Q3 ("Draw the state diagram of a fi…"); Q4(a) ("Draw the state diagram of a fi…"); Q4(b) ("Explain the difference between…"); Q5 ("Compare series and parallel re…"); Q6 ("Differentiate between compile …"); 11 spurious (got Q1, Q2, Q3, Q4, Q5, Q6, Q7, Q8, Q9, Q10, Q11)
- [dev] paper-28: missed Q1(b) ("Describe the role of the opera…"); Q4(b) ("Discuss the advantages of norm…"); 0 spurious (got Q1(a), Q2, Q3, Q4(a))
- [dev] paper-34: missed Q1(a) ("Define encapsulation and expla…"); Q1(b) ("Define encapsulation and expla…"); Q2(a) ("Describe the role of the opera…"); Q2(b) ("Construct an ER diagram for a …"); Q3(a) ("Identify the critical path in …"); Q3(b) ("Construct an ER diagram for a …"); 9 spurious (got Q1, Q2, Q3, Q4, Q5, Q6, Q7, Q8, Q9)
- [dev] paper-38: missed Q1 ("Evaluate the suitability of a …"); Q2(a) ("Discuss the advantages of norm…"); Q2(b) ("Summarize the main differences…"); Q3(a) ("Compare series and parallel re…"); Q3(b) ("State Ohm law and write its ma…"); Q3(c) ("Describe the role of the opera…"); Q4 ("Construct an ER diagram for a …"); Q5(a) ("Draw the state diagram of a fi…"); Q5(b) ("Analyze the time complexity of…"); Q5(c) ("Describe the role of the opera…"); Q6 ("Evaluate the suitability of a …"); 15 spurious (got Q1, Q2, Q3, Q4, Q5, Q6, Q7, Q8, Q9, Q10, Q11, Q12, Q13, Q14, Q15)
- [dev] paper-39: missed Q1 ("Discuss the advantages of norm…"); Q2(a) ("Justify the use of design patt…"); Q2(b) ("Apply Kirchhoff voltage law to…"); Q3(a) ("Discuss the advantages of norm…"); Q3(b) ("Explain the difference between…"); Q3(c) ("Discuss the advantages of norm…"); Q4(a) ("Justify the use of design patt…"); Q4(b) ("Identify the critical path in …"); Q4(c) ("Evaluate the suitability of a …"); Q5 ("Define encapsulation and expla…"); Q6(a) ("Compare series and parallel re…"); Q6(b) ("Define encapsulation and expla…"); Q6(c) ("Discuss the advantages of norm…"); 18 spurious (got Q1, Q2, Q3, Q4, Q5, Q6, Q7, Q8, Q9, Q10, Q11, Q12, Q13, Q14, Q15, Q16, Q17, Q18)

## Not yet measured

- Marks-sheet import (no importer exists yet), Bloom's level, question→CLO map, Syllabus Doctor gaps, gap explanations, intent router: see ROADMAP Day 4.
