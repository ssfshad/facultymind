# FacultyMind — Demo Script (draft, 2026-11-28)

International AI Builders Congress, DIU, Dec 26 2026. Target: **5 minutes on stage + 3 minutes Q&A.**
Pitch line: *"Accreditation work that takes days, done in minutes. The whole accreditation flow runs offline."*

Scope of that claim (keep it exact on stage and in Q&A): student records (names, IDs, marks) are processed by
FacultyMind's own AI path only, which is local-only or redacted before any cloud call. DASH's optional cloud
features (Claude (my login), screen help, the chat-screen mic via Whisper) do NOT pass the redactor yet
(FRD 3.3, 10.2): never say "every cloud call is redacted". In the demo Wi-Fi is off, so none of them run.

Everything below runs **offline** on the competition laptop (Wi-Fi off), local model qwen2.5:3b-instruct via Ollama.
Measured 2026-11-27 on a copy of a real teacher profile: **about 28 s machine time** for the whole flow on the development PC (8 GB laptop, 6 Dec: 50.6 s; 107.8 s with model load).

## Before going on stage (checklist)

- [ ] Wi-Fi **off**. Ollama running (`ollama list` shows qwen2.5:3b-instruct). Close games and other GPU-heavy apps.
- [ ] FacultyMind opened once and unlocked; Bloom's screen visited (it loads lazily).
- [ ] Desktop: `demo\ICE301_Midterm_Question_Paper.pdf` and `demo\ICE301_Midterm_Marks.xlsx`.
- [ ] Old `BAETE_Report_*.pdf` files cleared from the Desktop, so the new one is easy to find.
- [ ] Backup laptop or screen recording of the full flow, in case of hardware trouble.

## The 5 minutes

| Time | Show | Say |
|---|---|---|
| 0:00–0:30 | Title slide | "A BAETE accreditation file takes a department days: every question mapped to Bloom's levels and CLOs, attainment worked out per student, gaps explained. FacultyMind does it in minutes, on the teacher's own laptop." |
| 0:30–0:45 | Unplug network / Wi-Fi icon off | "No internet from here on. The whole accreditation flow runs on this laptop." |
| 0:45–1:30 | Bloom's → drop the question paper PDF | Results in ~14 s on the development PC (8 GB laptop: 8.1 s): a Bloom's level per question. "Rules handle the clear cases instantly; a local AI model handles only the uncertain ones. Every level shows its confidence and can be corrected." |
| 1:30–2:15 | ShadSync → import the marks sheet | Preview joins the sheet to the paper, suggests a CLO per question; import in 0.25 s. "35 students, 5 questions, joined to the paper we just analysed." |
| 2:15–3:15 | Attainment table + AI explanation | CLO attainment, weak CLOs highlighted. The local AI explains *why* (names the weakest question and its topic) and *what to change*. "Every number in this text is checked against the data before it is shown." |
| 3:15–3:45 | Export BAETE Report | PDF in 0.5 s. Open it. "Ready for the accreditation file." |
| 3:45–4:30 | Back to slides | Security: student names/IDs encrypted (AES-256-GCM), anonymised before FacultyMind's own cloud AI calls, student-data tasks local-only, PIN lock. DASH's cloud calls are not redacted yet. |
| 4:30–5:00 | Validation slide | Real numbers only (see below). Ask: pilot departments at DIU. |

## Numbers we can stand behind (update before the event)

- Hero flow on the 8 GB laptop (6 Dec): ≈ 50.6 s warm, ≈ 108 s including model load. Re-measure on RC1.
- Bloom's levels on 257 real DIU past questions (answer key by Claude, one non-blind rater): engine **67.7%** (79.8% within one level)
  exact (was 57.2% before 28 Nov). Measured on the questions the 28 Nov fixes were tuned on, so expect lower on
  new papers; quote it only with that caveat. Synthetic test set: 85.4% rules. **Not at the 90% target — do not claim 90%.**
- Teacher pilot: **none yet.** Replace with real figures (teachers, time saved per task) once the trial runs.
- 1094 tests (`npm test`: 1093 pass, 1 skip) plus 247 DASH tests (`src/dash2/test`), 22 Dec; marks import 100% cell-exact on 858 cells; attainment maths 100% (63 checks).

## Likely questions

- *What if the AI is wrong?* — Every level has a confidence; teachers correct it in one click; explanations are
  fact-checked and fall back to a code-written text if a number does not match.
- *Why local?* — Student data (names, IDs, marks) is personal data; local models keep it on the machine and work offline.
- *Does it work with our papers?* — PDF (text layer), Word (tables too) and photos (OCR). The Bloom's engine was
  scored on 257 real DIU questions (their extracted text); the upload pipeline itself was tested on the demo paper
  and synthetic papers, and photo OCR on real phone photos is weaker (best 64% end to end).
- *Business model?* — Per-department licence; accreditation season is the buying moment.
- *Does anything go to the cloud?* — Not student records: those tasks run on the local model or are refused, and
  FacultyMind's own cloud calls pass a redactor that fails closed. The teacher can optionally turn on Claude
  for ordinary drafting and for the DASH assistant's screen help; the stage setting is Claude (my login), but the accreditation flow still runs on the local model (keep Ollama running).
  Say: "The accreditation flow you just saw ran on the local model with Wi-Fi off. Claude is only for the assistant and other tasks." Redacting the
  assistant's cloud calls too is the next privacy item on our roadmap.

## Fallbacks during the demo

- Ollama not answering → Bloom's still finishes from the rules (0.3 s); the explanation falls back to the
  code-written text. Say: "and if the local model is busy, it still works — just with a simpler explanation."
- Window frozen → it is usually a full-screen app holding the GPU; switch to the backup recording.
