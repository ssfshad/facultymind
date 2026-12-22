# FacultyMind: pitch and demonstration

International AI Builders Congress, 26 December 2026, DIU.

Run from source: `npm run dev` on branch `fable/dec11-bugs`. Provider: **Claude (my login)**. Local model: **qwen2.5:3b-instruct** in Ollama.

Three rules for the stage: **clicks only for the hero flow**, **never type into chat**, **do not press F12**.

## 1. The pitch

### 30-second version

> I'm Shad, from Daffodil International University.
>
> Every semester, teachers prepare outcome-based education files for BAETE accreditation. Each exam question needs a Bloom's level and a course outcome. Then attainment has to be worked out from the marks, and every weak outcome explained.
>
> That takes days. FacultyMind does it on the teacher's own laptop, offline.
>
> Accreditation work that takes days, done in minutes. The whole accreditation flow runs offline.

### 2-minute version

> I'm Shad, from Daffodil International University. I built FacultyMind alone.
>
> The problem. For BAETE accreditation, a teacher maps every exam question to a Bloom's level and a course learning outcome. Then works out CLO, CO and PO attainment from the marks sheet. Then explains each gap. It is slow, repetitive work, and it is done by hand.
>
> What FacultyMind does. You give it the question paper and the marks sheet. It sets a Bloom's level for each question. It maps each question to a CLO. Its engine, ShadSync, calculates CLO, CO and PO attainment and finds the gaps. A local AI model explains why each weak CLO is weak and what to change. Then it exports a BAETE-ready PDF.
>
> How it is built. It is a Windows desktop app. The model runs on the laptop through Ollama, so the flow works with no internet. Student names and IDs are encrypted on disk. Student-data tasks run on the local model only, or they are refused. The attainment numbers come from code, not from the model. Every number in the AI explanation is checked against the data before it is shown.
>
> Where it stands. The flow you will see runs end to end. No teacher has used it yet. On real past questions the Bloom's accuracy is below my 90 percent target, so every level shows a confidence and the teacher can correct it.
>
> What I want next. A few teachers to try it on one course before 26 December.
>
> Accreditation work that takes days, done in minutes. The whole accreditation flow runs offline.

## 2. Before you walk on

**Laptop**

- [ ] Charger plugged in. Sleep and screen-off set to Never.
- [ ] Phone hotspot charged and tested once. The laptop remembers it.
- [ ] Notifications from other apps silenced. Games and GPU-heavy apps closed.

**App and model**

- [ ] The installed FacultyMind is RC1 (`build/FacultyMind-Setup-1.0.0.exe`, SHA-256 in `docs/RELEASE-NOTES.md`).
- [ ] `ollama list` shows `qwen2.5:3b-instruct`. Ollama is running.
- [ ] FacultyMind quit fully (tray too), then open the installed app. Unlock with the PIN.
- [ ] Settings → AI & keys: provider is **Claude (my login)**.
- [ ] Open Bloom's Engine once (it loads lazily). Open ShadSync OBE once.
- [ ] DevTools closed. Do not press F12.

**Files, in `Desktop\demo`**

- [ ] `ICE301_Midterm_Question_Paper.pdf` and `ICE301_Midterm_Marks.xlsx` (seeded demo data only).
- [ ] The department routine file. A copy is in the repo: `tests\fixtures\class-routine-ice-fall2026.pdf`.
- [ ] Old `BAETE_Report_*.pdf` files deleted from the Desktop.
- [ ] A screen video of one clean hero run, ready to play.

**Morning run on the installed app (hotspot on for the voice part)**

- [ ] One full hero run with Wi-Fi off. It also loads the model.
- [ ] Schedule → Import routine → `DB` → 10 classes.
- [ ] The whole voice sequence once, in order. Cut any line that fails twice.
- [ ] If DASH offers "Want me to learn your voice?", do it now (about 2 minutes), not on stage.

**Set the stage for DASH**

- [ ] Gmail connected. Send yourself one test email with a plain subject.
- [ ] Brave open on youtube.com. A second tab with one YouTube video open (fallback).
- [ ] Local Vault: test items deleted, so the saved link stands alone.
- [ ] Notepad open and empty. File Explorer closed.
- [ ] iPad poster up.
- [ ] Last: Wi-Fi **off**. FacultyMind in front.

## 3. Run of show (about 9 minutes)

| Time | Segment | Say | Do | Audience sees |
|---|---|---|---|---|
| 0:00–1:00 | A. Pitch | The 30-second pitch. "No internet from here on." | Point at the Wi-Fi icon: off. | The laptop is offline. |
| 1:00–4:00 | B. Hero flow | "A question paper and a marks sheet. Nothing else." | Bloom's Engine → CLO Mapper → paper. ShadSync OBE → Import marks sheet → Export BAETE. | A Bloom's level per question, attainment, weak CLOs explained, the PDF. |
| 4:00–5:00 | C. Import routine | "The department routine, as the office sends it." | Schedule → Import routine → `DB` → Add. | 10 classes in the timetable. |
| 5:00–8:15 | D. DASH voice | "Now I turn the internet on. Not for student data." | Hotspot on. Hold Ctrl+Alt for each line. Ctrl+Win in Notepad. | Schedule, reminder, email reply, browser, vault, dictation. |
| 8:15–9:00 | E. Close | The closing line and the ask. | Hands off the laptop. | You, and the poster. |

Still in voice at 8:00? Stop where you are and go to the close.

**If the slot is 5 minutes**, use the timed script in `docs/DEMO-SCRIPT.md` instead of this run of show.

## 4. Each segment in detail

### A. Pitch (1 minute)

1. Stand clear of the laptop. Say the 30-second pitch.
2. Point at the Wi-Fi icon. Say:

> No internet from here on. Everything you see next runs on this laptop.

### B. Hero flow (3 minutes, Wi-Fi off, clicks only)

1. **Click:** sidebar **Bloom's Engine** → tab **CLO Mapper**. Not Lesson Plan.
2. **Enter** course code `ICE301`. **Drop** `ICE301_Midterm_Question_Paper.pdf`.
   - Expect: five questions, each with a Bloom's level (C1 to C5 in rehearsal), in a few seconds.
   - If it fails: drop the file again. If the model is not answering, the levels still come from the rules. Carry on.

> Rules handle the clear questions at once. The local model handles only the uncertain ones. Every level shows its confidence, and the teacher can correct it.

3. **Click:** sidebar **ShadSync OBE** → course **ICE301** → **Import marks sheet** → pick `ICE301_Midterm_Marks.xlsx`.
   - Expect: a preview that joins the sheet to the paper and suggests a CLO for each question.
4. **Click:** **Import**.
   - Expect: CLO, CO and PO attainment. CLO3 and CLO4 are weak in the demo data.
   - If it fails: Cancel, then Import marks sheet again. Second failure: play the screen video.

> Thirty-five demo students, five questions, joined to the paper we just analysed. These numbers are calculated by code, not by the model.

5. **Wait** for the card **"Why these CLOs are weak — and what to change"**. It took 17 seconds in the first rehearsal run. Talk while it loads.
   - If the text is plainer than in rehearsal, that is the code-written fallback. Say: "If the local model is busy, it still works, with a simpler explanation."

> The local model explains why each CLO is weak and what to change. Every number in this text is checked against the data before it is shown.

6. **Click:** **Export BAETE**. If the button says "Waiting for the explanation...", wait.
   - Expect: a new `BAETE_Report_….pdf` on the Desktop. Open it. Scroll to the explanation.
   - If it fails: click once more. Then stay on the attainment screen and move on.

> Ready for the accreditation file. That was the whole job, offline.

### C. Import routine (1 minute, still offline)

1. **Click:** sidebar **Schedule** → **Import routine** → pick the routine file.
   - Expect: "What is your teacher initial?" and the initials as chips.
2. **Type** `DB` (or click its chip) → **Show my week**.
   - Expect: 10 classes.
3. **Tick** the box that removes the classes already there → **Add to my timetable**.
   - Expect: the week in the grid, times in 12-hour format as on the DIU routine.
   - If it fails: try once more. Then say the skip line.

> The routine comes as one sheet for the whole department. I give my initial and get my week.

Skip line: "I'll leave the routine for questions." Go to D.

Spare, only if it passed this morning and you are ahead of time: Bloom's Engine → **Knowledge Base** → course code → **Select Question Paper** (a PDF) → **Parse & Import**. Or open **Settings** and show the five sections.

### D. DASH voice (about 3 minutes, hotspot on)

1. Turn the phone hotspot on. Wait for the Wi-Fi icon. Say:

> Now I turn the internet on. The assistant, DASH, uses it for speech recognition and for ordinary tasks. Student-data tasks still run on the local model only.

2. Hold **Ctrl+Alt**, speak, release. One line at a time. Wait for each result.

| # | Say (hold Ctrl+Alt) | Expect | If it fails |
|---|---|---|---|
| 1 | "What's my schedule today" | Today's classes. | Repeat once. Then click Schedule. |
| 2 | "Remind me at 3 pm to submit the marks" | A reminder at 15:00, "Submit the marks". | Say: "Remind me in 30 minutes to submit the marks". |
| 3 | "Did any new email come" | The inbox answer, with your test email. | Click Email Intel. |
| 4 | "Reply to the last email" | A draft with Send / Edit by voice / Discard. Click **Send**. | Skip. Go to line 5. |
| 5 | "Open the browser" | Brave comes to the front. | Say "Open Brave". Then click Brave. |
| 6 | "Go to YouTube" | youtube.com. | Click the YouTube tab. |
| 7 | "Click on the first video" | DASH says it is working on it, then a video opens. Needs the model over the hotspot. | After about 10 seconds, click the fallback video tab by hand. |
| 8 | "Copy the video link" | The link is copied. | Click the address bar, press Ctrl+C. |
| 9 | "Save the video link in the vault" | "Saved to your vault as a link", with Open link. | Say: "Save it in the vault". Then skip to 11. |
| 10 | "What link have I saved in the vault" | The YouTube link, with an Open button. | Click Local Vault. |
| 11 | "Open file explorer" | File Explorer opens. | Skip 11 and 12. |
| 12 | "Close file explorer" | It closes. | Close it by hand. |
| 13 | "Open Google and search pizzaburg near Daffodil University" | Google results. | Skip. |

If 3 pm has already passed, use the "in 30 minutes" wording for line 2.

3. **Dictation.** Click into Notepad. Hold **Ctrl+Win**, speak, release. Say:

> FacultyMind types what I say into any app.

   - Expect: the words appear in Notepad. DASH does not answer.
   - If a flash says "Dictation did not start": click into Notepad and repeat once. Then move on.

Hotspot will not connect? Say: "Voice needs the internet, and the network here is not helping. The core you saw needs none." Go to the close.

### E. Close (45 seconds)

Use section 6.

## 5. Likely questions and honest answers

**Where does the data go?**
Student names, IDs and marks are stored and analysed on the laptop. Names and IDs are encrypted on disk with AES-256-GCM; the key sits in Windows Credential Manager. Marks are not encrypted on disk. Student-data tasks run on the local model or are refused. FacultyMind's own AI path replaces names and IDs with placeholders before any cloud call. The exceptions: the DASH assistant's cloud calls are not redacted, DASH Hands can send a screenshot or page text to Claude, email sorting sends the sender and first line of a message, and the chat microphone uses cloud transcription when configured. DASH voice uses local models. Never say "every cloud call is redacted".

**Can all of this run on a local model?**
Say: "The accreditation flow you just saw ran on the local model with Wi-Fi off. Claude is only for the assistant and other tasks."
The accreditation flow you saw already does: it runs on the local model with Wi-Fi off. FacultyMind's other AI tasks can be switched to the local model in Settings. The DASH assistant's open questions still need Claude; a local fallback for it is not built yet.

**Which model, and why local?**
qwen2.5:3b-instruct through Ollama. It fits an 8 GB laptop. gemma4:e2b can be selected on a 16 GB machine. Local because student records are personal data, and because it works with no internet. For non-student tasks the provider today is Claude, through my own login.

**How accurate is it, and how is that measured?**
There is a written quality bar and an eval with a fixed 70/30 split. Attainment maths matches a hand-computed reference: 100 percent. Marks-sheet import is cell-exact: 100 percent. Bloom's level: on a 41-item held-out test set, written by one author, the rules score 85.4 percent, and rules plus the local model 95.1 percent. On 257 real DIU past questions it is 67.7 percent exact, 79.8 percent within one level. That answer key came from one non-blind rater, an AI, and the engine was tuned on those questions. The target is 90 percent. It is not there. That is why every level shows a confidence and can be corrected.

**What is not finished?**
Bloom's accuracy on real papers. Whole-database encryption: student fields are encrypted, SQLCipher is still blocked. Redaction for the assistant's cloud calls. One teacher per installation, no department view. The DIU Teachers Portal screens are a local stand-in, not a live connection. Several things shown today were built this month.

**Real users so far?**
None. No teacher has used it yet. Next: pilot teachers at DIU, and an independent Bloom's test set from real department papers, labelled by hand.

**BAETE specifics?**
It follows the OBE chain: question → CLO → CO → PO. A CLO under 60 percent is flagged as a gap. The PDF holds the attainment results and the explanation. No department has used the report in a real submission yet. That check is what a pilot is for.

**Cost and commercialisation?**
The plan is a per-department licence, sold around accreditation season. There is no price yet. The local model has no per-use fee.

**How is this different from ChatGPT?**
It runs on the laptop, offline. A marks sheet should not be pasted into a cloud chatbot. The numbers come from code and match a hand-computed reference. The AI explanation is fact-checked, with a code-written fallback. And it ends in the report the department needs, not in a chat answer.

**What if the AI is wrong?**
The teacher stays in charge. Bloom's levels can be corrected. The suggested CLO for each question is confirmed before import.

## 6. Closing line and the ask

> You saw a question paper and a marks sheet become a BAETE report, on a laptop with no internet.
>
> No teacher has used FacultyMind yet. That is the next step, and I need your help with it.
>
> Two things. Tell me what looked wrong or unclear today. And if you teach a course this semester, try it with me on one midterm paper and its marks sheet before 26 December.
>
> Accreditation work that takes days, done in minutes. The whole accreditation flow runs offline. Thank you.

Ask for: **feedback** on the report and the flow, and **pilot teachers** (one course each).

## 7. Emergency card

Five things that can go wrong, and the one-line fix.

| What goes wrong | Fix |
|---|---|
| 1. The local model does not answer or is slow. | Carry on. Bloom's finishes from the rules and the explanation falls back to code-written text. Say: "If the local model is busy, it still works, with a simpler explanation." |
| 2. The hotspot or voice does not work. | Skip segment D. Show the same things by clicks (Schedule, Email Intel, Local Vault) or go to the close. |
| 3. DASH mishears or does the wrong thing. | Repeat the exact line once. Then do it by hand and say the next line. |
| 4. The app hangs or the window freezes. | Do not type in chat (offline it waits 90 seconds). Quit fully, tray too, and reopen the installed app. While it starts, play the screen video. |
| 5. The installed app fails. | Play the screen video. Only if the laptop has the repo and `node_modules`: `git checkout f76bb4a` (the RC1 commit), then `npm run dev`. |

Demo files missing? `git checkout origin/fable/demo-files -- scripts/make-demo-files.js`, then `node scripts/make-demo-files.js`.

Always: **clicks only. No typed chat. No F12. One retry, then move on.**
