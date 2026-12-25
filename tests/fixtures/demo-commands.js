'use strict';
/**
 * DEMO-CORPUS (Shad, 2026-12-11 night): "train DASH with 1000+ commands so it understands no matter how I say it".
 *
 * DASH routes by rules first (no model), so "training" here means: every way of saying each demo command,
 * generated from core wordings × lead-ins × tails, is run through the REAL routing code in two suites:
 *   - tests/unit/demo-corpus-fm.test.js   FacultyMind side: src/main/dash2-app-router decide() + intent rules
 *   - src/dash2/test/demo-corpus.test.js  DASH side: reflex rules client + router (open app / site / search / copy link)
 * A sentence that routes wrong fails the suite, and the rule is fixed, not the sentence.
 *
 * Shad's Dec 12 demo, in order: schedule → reminder → new email? → reply to the last email → open the browser →
 * YouTube → click a video → copy the link → save it in the vault → what link did I save → open / close File
 * Explorer → Google "pizzaburg near daffodil university".
 */

const LEAD_FM = ['', 'hey dash ', 'dash, ', 'please ', 'can you ', 'could you ', 'okay dash, ', 'dash please ', 'now ', 'hey dash, can you '];
const TAIL_FM = ['', ' please', ' for me', ' now', '.', '?'];
const LEAD_DASH = ['', 'hey dash ', 'dash, ', 'please ', 'can you ', 'okay dash '];
const TAIL_DASH = ['', ' please', ' for me', '.'];

function expand(cores, leads, tails) {
  const out = new Set();
  for (const c of cores) for (const l of leads) for (const t of tails) {
    let s = (l + c + t).replace(/\s+/g, ' ').trim();
    if (t === '?' && /[.!?]$/.test(c)) continue;
    s = s.replace(/\?\./, '?').replace(/\.\?/, '?');
    out.add(s);
    out.add(s.charAt(0).toUpperCase() + s.slice(1));
  }
  return [...out];
}

// ── FacultyMind side: decide() must hand these to FacultyMind with this intent ──────────────────────────────
const FM = {
  SCHEDULE_QUERY: [
    "what's my schedule today", 'what is my schedule today', "what's my schedule", 'what classes do I have today',
    'do I have any class today', 'do I have a class tomorrow', "what's my routine today", "what's on my timetable today",
    'when is my next class', "what's my next class", 'which class do I have next', 'show my schedule for today',
    'tell me my schedule', 'what classes do I have tomorrow', 'any class today', 'do I have class on Monday',
    'what time is my first class tomorrow', 'how many classes do I have today', "what's my timetable for tomorrow",
    'read my schedule', 'tell me about my schedule', 'what does my day look like', 'what is my routine for today',
    'do I have any classes this afternoon', 'when is my ICE2341 class', 'what room is my next class in',
  ],
  REMINDER_SET: [
    'remind me at 3 pm to submit the marks', 'set a reminder for the 4 pm meeting', 'remind me in 30 minutes to call the dean',
    'remind me tomorrow at 9 to take the attendance', 'remind me to check the emails in 10 minutes',
    'remind me at 2:30 about the faculty meeting', 'set a reminder at 10 am tomorrow for the exam',
    "don't let me forget the meeting at 4", 'remind me 15 minutes before my ICE2341 class', 'remind me tonight at 8 to grade the quiz',
    'remind me in an hour to leave', 'set an alarm for 5 pm', 'remind me at 1 pm to have lunch', 'set a reminder for tomorrow 11 am, exam committee',
    'remind me after 20 minutes to submit the grades', 'remind me at four to call the office', 'remind me at 3:15 to go to the lab',
    'notify me at 3 pm about the viva', 'remind me in 5 minutes', 'remind me at 9 tomorrow morning to print the question paper',
  ],
  EMAIL_FETCH: [
    'did any email come', 'any new email', 'did I get any new emails', 'check my inbox', 'any new emails today',
    'do I have any new mail', 'has any email come in', 'what emails came today', 'is there any new email',
    'check if any email came', 'did any mail arrive', 'show me the new emails', 'how many emails came today',
    'any mail for me', 'check my emails', 'did I receive any email today', 'has anyone emailed me', 'any email today',
    'did any new email come', 'are there any new emails', 'check for new emails', 'what new emails do I have',
    'anything new in my inbox', 'did I get any mail', 'check whether any email came or not', 'any email came or not',
  ],
  EMAIL_REPLY: [
    'reply to the last email', 'reply to the latest email', 'answer the last email', 'reply to the most recent email',
    'send a reply to the last email', 'reply to the last mail saying I will attend', 'write a reply to the last email',
    'respond to the last email', 'reply to the recent email', 'reply to the last one', 'reply to that last email',
    'reply to the newest email', 'reply to the last email and say thank you', 'answer the latest mail',
    'reply to the last email, tell them I will join', 'reply to the last email: noted, thank you',
    // EMAIL-P4: a reply to a named person (it used to reach the EMAIL_DRAFT stub)
    'reply to the registrar saying yes', 'draft a reply to Rahim saying I will be late', 'reply to the dean saying I will attend the meeting',
    'write back to the registrar saying thank you', 'draft a reply to the last email from the department head',
  ],
  // EMAIL-P4: a new email by chat or voice; draft / write / compose start the same card as "send"
  EMAIL_SEND: [
    'draft an email to the dean about the lab budget', 'write an email to the registrar asking for the exam dates',
    'compose a mail to the department head about the meeting', 'send an email to the dean saying the lab is ready',
    'email the registrar about the transcript', 'write an email to rahim@diu.edu.bd saying the class is cancelled',
    'draft a mail to Karim saying the quiz is on Sunday', 'write Rahim an email about the quiz',
  ],
  VAULT_SAVE: [
    'save it in the vault', 'save the video link in the vault', 'save this link in the vault', 'save the link to my vault',
    'keep this link in my vault', 'store the video link in the vault', 'save that in the vault', 'put the link in the vault',
    'save the youtube link in my vault', 'save this video link to the vault', 'save it to the vault', 'add this link to the vault',
    'save the copied link in the vault', 'keep it in the vault', 'save this url in the vault', 'save the link in vault',
    'save it in my vault', 'save the video link to vault', 'store it in the vault', 'save this in the vault',
    'save the link I copied in the vault', 'save this youtube video in the vault', 'vault e link ta save koro', 'save the link into the vault',
  ],
  VAULT_SEARCH: [
    'what link have I saved in the vault', 'what links do I have in the vault', 'what did I save in the vault', "what's in my vault",
    'show me my vault', 'show what I saved in the vault', 'which link did I save in the vault', 'what have I saved in my vault',
    'list my vault items', 'find the youtube link in my vault', 'show me the saved links in the vault', 'what is in the vault',
    'do I have any link in the vault', 'what did I just save in the vault', 'which links are in my vault', 'what link did I save',
    'show the vault', 'what is saved in the vault', 'open the link I saved in the vault', 'what links have I saved',
    'tell me what I saved in the vault', 'find the link in the vault', 'what did I keep in the vault', 'show my saved links',
  ],
};
// A vault ask may also open the Vault screen: both count.
const FM_ALSO_OK = { VAULT_SEARCH: [{ kind: 'nav', view: 'vault' }] };

// ── DASH side: the reflex rules must fire these (or leave them to Hands) ───────────────────────────────────
const DASH = {
  open_browser: {                      // -> open_app, the Brave entry (the default browser on the demo laptop)
    cores: ['open brave', 'open the browser', 'open my browser', 'launch brave', 'open brave browser', 'start the browser',
      'bring up brave', 'open up the browser', 'open a browser', 'launch the browser', 'start brave browser', 'open web browser',
      'open the brave browser', 'pull up brave', 'open the web browser', 'start brave', 'launch my browser', 'open browser'],
  },
  open_youtube: {                      // -> open_site https://www.youtube.com
    cores: ['go to youtube', 'open youtube', 'open youtube.com', 'take me to youtube', 'pull up youtube', 'go to youtube.com',
      'open the youtube website', 'bring up youtube', 'launch youtube', 'open youtube dot com', 'go to the youtube site',
      'open up youtube', 'youtube open', 'navigate to youtube', 'visit youtube', 'go to youtube website'],
  },
  copy_link: {                         // -> copy_link
    cores: ['copy the video link', 'copy this video link', 'copy the link', 'copy this link', 'copy the url', 'copy the video url',
      'copy the link of this video', 'grab the link', 'copy the address', 'copy this page link', 'copy the youtube link', 'copy link',
      "copy this video's link", 'copy the link to this video', 'copy the url of this video', 'get the link', 'copy the web address',
      'copy the link of the video', 'copy video link', 'copy this url'],
  },
  open_explorer: {                     // -> open_app File Explorer
    cores: ['open file explorer', 'open the file explorer', 'open explorer', 'open my files', 'launch file explorer', 'open files',
      'bring up file explorer', 'start file explorer', 'open windows explorer', 'open the explorer', 'open up file explorer',
      'pull up file explorer', 'open file manager', 'open the files app'],
  },
  close_explorer: {                    // -> close_window
    cores: ['close file explorer', 'close the file explorer', 'close explorer', 'close the explorer window', 'close file explorer window',
      'close the file explorer window', 'close the files window', 'close windows explorer', 'now close file explorer', 'close the file manager',
      'exit file explorer', 'quit file explorer', 'close that file explorer'],
  },
  web_search: {                        // -> web_search with the place in the query (clause 2 when "open google and ...")
    cores: ['search pizzaburg near daffodil university', 'google pizzaburg near daffodil university', 'search for pizzaburg near daffodil university',
      'look up pizzaburg near daffodil university', 'search pizzaburg near daffodil university on google', 'open google and search pizzaburg near daffodil university',
      'go to google and search for pizzaburg near daffodil university', 'google search pizzaburg near daffodil university',
      'web search pizzaburg near daffodil university', 'search on google pizzaburg near daffodil university', 'search google for pizzaburg near daffodil university',
      'open google and search for pizzaburg near daffodil university', 'search pizza burg near daffodil university', 'do a google search for pizzaburg near daffodil university',
      'open the browser and search pizzaburg near daffodil university', 'find pizzaburg near daffodil university on google',
      'search for pizzaburg near daffodil international university', 'look for pizzaburg near daffodil university on google'],
    query: /pizza ?burg near daffodil (international )?university/i,
  },
  hands: {                             // screen work: the reflex layer must NOT fire anything; Hands takes it
    cores: ['click on the first video', 'click on a video', 'play the first video', 'click the first result', 'click on the video',
      'click the first video', 'click on the second video', 'play the second video', 'scroll down and click a video', 'click the top video',
      'click on the first one', 'select the first video', 'open the first video', 'click the search box', 'click on the search bar'],
  },
};

function fmSentences() {
  const out = [];
  for (const [intent, cores] of Object.entries(FM)) for (const s of expand(cores, LEAD_FM, TAIL_FM)) out.push({ text: s, intent });
  return out;
}
function dashSentences() {
  const out = [];
  for (const [kind, d] of Object.entries(DASH)) for (const s of expand(d.cores, LEAD_DASH, TAIL_DASH)) out.push({ text: s, kind, query: d.query || null });
  return out;
}

module.exports = { FM, FM_ALSO_OK, DASH, expand, fmSentences, dashSentences, LEAD_FM, TAIL_FM, LEAD_DASH, TAIL_DASH };
