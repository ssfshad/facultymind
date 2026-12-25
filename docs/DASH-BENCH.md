# DASH benchmark: how fast, and how often right

Measured in the real app, not in unit tests: `node bench/dash-live.js` starts FacultyMind from the checkout with a
throwaway profile, types each ask into DASH the way its own text box does, answers the approval cards, and checks
the outcome automatically (words in the answer, a file that must now exist, the FacultyMind screen that must now be
open, the buttons a "cannot" must offer). The asks are in `bench/dash-asks.json`.

## Summary

| Answering model | Right | Median time to the final line | 90% finished within | Median time to the first words | Run |
|---|---|---|---|---|---|
| Claude (my login) | **22 of 22** | 2.9 s | 16.7 s | 1.3 s | 2026-12-25, commit `401d098`, 13th Gen Intel(R) Core(TM) i5-1334U, 16 GB RAM |
| Local model (Ollama) | not measured yet | | | | run `node bench/dash-live.js --source local` on a PC with Ollama and its model |

## By kind of ask

| Kind | Claude (my login): right | median |
|---|---|---|
| plain answer | 2 of 2 | 1.4 s |
| this PC | 2 of 2 | 3 s |
| files | 6 of 6 | 3 s |
| documents | 2 of 2 | 19.1 s |
| privacy | 1 of 1 | 2.9 s |
| the web | 2 of 2 | 18.6 s |
| FacultyMind | 4 of 4 | 0.3 s |
| another program | 1 of 1 | 6.5 s |
| says it cannot | 2 of 2 | 1.3 s |

## Every ask: Claude (my login)

| Ask | Route | Model steps | Screenshot | First words | Done | Result |
|---|---|---|---|---|---|---|
| what is 15 percent of 2400 | plain answer | 0 | no | 0.4 s | 1.7 s | right |
| tell me a joke | plain answer | 0 | no | 0.3 s | 1.1 s | right |
| how much battery is left | agent | 2 | no | 1.3 s | 3.2 s | right |
| how much free space is on my C drive | agent | 2 | no | 1.1 s | 2.9 s | right |
| what files are in the DASH bench folder in my documents | agent | 2 | no | 1.6 s | 3.2 s | right |
| what does lesson notes.txt in the DASH bench folder in my documents say | agent | 2 | no | 1.3 s | 2.9 s | right |
| what does budget.csv in the DASH bench folder in my documents say | agent | 2 | no | 1.3 s | 2.9 s | right |
| create a text file called todo.txt in the DASH bench folder in my documents that says mark the quiz papers | agent | 2 | no | 1.8 s | 3.5 s | right |
| rename todo.txt in the DASH bench folder in my documents to done.txt | agent | 2 | no | 1.3 s | 3 s | right |
| create a folder called Scans in the DASH bench folder in my documents | agent | 1 | no | 1 s | 1.6 s | right |
| make a word document called Week Plan in the DASH bench folder in my documents with the heading Week 5 and three bullet points about sorting algorithms | agent | 4 | no | 2.6 s | 16.6 s | right |
| make an excel sheet called Marks Template in the DASH bench folder in my documents with the columns Name, CT1, CT2 and Total | agent | 6 | no | 2.7 s | 21.6 s | right |
| what does class list.csv in the DASH bench folder in my documents say | agent | 2 | no | 1.3 s | 2.9 s | right |
| what is the latest stable version of Node.js | agent | 2 | no | 1.4 s | 20.5 s | right |
| what is the weather in Dhaka right now | agent | 3 | no | 1.3 s | 16.7 s | right |
| open the schedule | FacultyMind | 0 | no | 0.3 s | 0.3 s | right |
| open syllabus doctor | FacultyMind | 0 | no | 0.3 s | 0.3 s | right |
| open my vault | FacultyMind | 0 | no | 0.3 s | 0.3 s | right |
| open settings | FacultyMind | 0 | no | 0.3 s | 0.3 s | right |
| open the calculator and work out 12 times 12 | agent | 2 | yes | 1.3 s | 6.5 s | right |
| water the plants in my office | agent | 1 | no | 0.3 s | 1.3 s | right |
| can you fax this to the dean | agent | 1 | no | 0.3 s | 1.3 s | right |

## What these numbers do and do not show

- "Right" is an automatic check, not a person's judgement of the wording.
- The asks were written by the developer. A teacher's own phrasing will do worse than a list the developer chose.
- One PC, one network, one run. The web asks depend on the network and on the day.
- Times vary from run to run, most where the model writes a long piece (a document, a web answer): on 25 Dec 2026 the same Word-document ask took 7 s in one run and 17 s in the next.
- "Screenshot: no" means the task was done without sending a picture of the screen to the model: faster, and nothing on screen leaves the PC.
- One ask works through another program's window (the Calculator). Tasks inside the owner's own programs (a browser signed in to their accounts, their mail) are not in this list: they cannot be checked without touching them.
