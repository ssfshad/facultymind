# FacultyMind eval report

Commit: `6714dea` (+ uncommitted changes) · Run: 2026-11-10T23:18:05.116Z

| Component | Metric | Result | Target | n | Status |
|---|---|---|---|---|---|
| Intent router (local model) | agreement with intended intent (ambiguous excluded) | 82.8% | 90.0% | 29 commands (test) | FAIL |

## Details

### Intent router (local model)
test 24/29 (clean 19/22, typo 3/3, banglish 2/4); dev 59/64 = 92.2% (clean 41/43, typo 5/5, banglish 13/16); 7 ambiguous not scored; median 2224 ms per command

Failures:
- [dev] "marks entry korbo ICE415 er jonno" (banglish): expected SHADSYNC_UPDATE, got DATA_EDIT
- [dev] "show the result sheet" (clean): expected DIU_PORTAL_NAV, got DIU_PORTAL_QUERY
- [dev] "portal er dashboard dekhao" (banglish): expected DIU_PORTAL_NAV, got PORTAL_OPEN
- [dev] "modify my Sunday class time to 11am" (clean): expected DATA_EDIT, got SCHEDULE_QUERY
- [dev] "ki khobor?" (banglish): expected GENERAL_CHAT, got MEMORY_STATUS

## Not yet measured

- Bloom's level, question→CLO map, Syllabus Doctor gaps, gap explanations: see ROADMAP Day 4.
