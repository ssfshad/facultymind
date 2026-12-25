'use strict';
// DASH-TEACH (2026-12-25): what happens after DASH says "I cannot do that yet".
//
//   "Teach me"        -> DASH asks for the steps; the next thing the person says or types IS the steps,
//                        kept with the ask they belong to (learn/howtos.js) and followed next time.
//   "Add to my list"  -> the ask is kept, in the person's words, to be taught later.
//   "what is on my list", "what did I teach you to do", "forget what I just taught you"
//
// The conversation only: no model, no Electron. The host (companion/index.js) gives it the how-to store,
// the agent's last "cannot" and a way to speak, and asks intercept() about every ask before routing it.
// Nothing here can make DASH do anything: a taught task still runs through the agent and its cards.
const { parseSteps, asksWishList, asksHowtoList } = require('./learn/howtos');

const TEACH_WINDOW_MS = 2 * 60 * 1000;        // how long DASH waits for the steps after "Teach me"
const CANT_FRESH_MS = 10 * 60 * 1000;         // how long "teach you" / "add it to my list" still mean the last stuck ask
const FORGET_WINDOW_MS = 5 * 60 * 1000;       // how long "forget what I just taught you" means the last one

const LEAD = '^\\s*(?:(?:hey|ok|okay|so|well|fine|sure|alright|please|dash|no|yes|yeah)[,.!\\s]+)*';
// "I'll teach you", "let me show you how", "here is how you do it"
const OFFER_RE = new RegExp(LEAD + "(?:(?:i(?:'ll| will| can)|let me|let's|i want to) (?:teach|show|tell) you(?: how(?: to do (?:it|that))?)?|teach you|here(?:'s| is) how(?: (?:you|to) do (?:it|that))?|(?:this|here) is how)\\s*[.!]*$", 'i');
// "add it to my list", "put that on my to-do list", "note it for later", "remember that for later"
const KEEP_RE = new RegExp(LEAD + '(?:(?:add|put|keep|save|note|write) (?:it|that|this)(?: down)? (?:to|on|in|for) (?:my |the |your )?(?:(?:to-?do|wish|teach|learning) ?)?(?:list|later)|(?:note|remember|keep) (?:it|that|this) for later|add (?:it|that) to (?:the )?list)\\s*[.!]*$', 'i');
// "forget what I just taught you", "forget those steps", "that was not the steps"
const FORGET_RE = new RegExp(LEAD + "(?:forget (?:what i (?:just )?(?:taught|told|showed) you|those steps|the steps|that(?: one)?)|(?:that|those) (?:was|were)(?:n't| not) the steps|scrap (?:that|those steps))\\s*[.!]*$", 'i');

function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

const LINES = {
  ask: 'Tell me the steps in your own words and I will follow them next time. Or say "never mind".',
  nothing: 'There is nothing I was stuck on just now. When I cannot do something, I will ask you to teach me.',
  cancelled: 'Okay, not this time.',
  kept: 'Kept on your list. Ask "what is on my list" whenever you want to hear it.',
  alreadyKept: 'That is already on your list.',
  noWishes: 'Your list is empty. I will offer to add things I cannot do yet.',
  noHowtos: 'You have not taught me any tasks yet.',
  forgot: 'Forgotten. Teach me again whenever you like.',
  nothingToForget: 'There is nothing I was just taught.',
};

// howtos: learn/howtos.js store. lastCant(): { request, endedAt } for the agent's last "cannot" (or null).
// say(line, source): one line shown and, for a spoken ask, said. now(): ms.
function createTeach({ howtos, lastCant = () => null, say = () => {}, now = () => Date.now(), log = () => {} } = {}) {
  let pending = null;          // { goal, at }: waiting for the steps
  let taught = null;           // { goal, at }: the last how-to kept, for "forget what I just taught you"

  const stuck = () => { let c = null; try { c = lastCant(); } catch (_) { c = null; } return c && c.request && now() - (c.endedAt || 0) < CANT_FRESH_MS ? c : null; };
  const waiting = () => Boolean(pending && now() - pending.at < TEACH_WINDOW_MS);

  // The Teach me button, or "let me teach you". -> true when DASH is now listening for the steps.
  function start(source) {
    const c = stuck();
    if (!c) { say(LINES.nothing, source); return false; }
    pending = { goal: String(c.request), at: now() };
    log('teach: waiting for the steps of "' + clip(c.request, 60) + '"');
    say(LINES.ask, source);
    return true;
  }

  // The Add to my list button, or "add it to my list".
  function keep(source) {
    const c = stuck();
    if (!c) { say(LINES.nothing, source); return false; }
    const r = howtos.wish(c.request);
    if (!r || r.error) { say('I could not keep that: ' + ((r && r.error) || 'something went wrong') + '.', source); return false; }
    pending = null;
    say(r.already ? LINES.alreadyKept : LINES.kept, source);
    return true;
  }

  // The words that follow "Teach me". -> 'taught' | 'cancelled' | 'again' (asked to say it again) | null (not waiting)
  function hear(text, source) {
    if (!waiting()) { pending = null; return null; }
    const p = parseSteps(text);
    if (p.cancel) { pending = null; say(LINES.cancelled, source); return 'cancelled'; }
    if (p.error) { pending.at = now(); say('I did not get that: ' + p.error + '. Tell me the steps, or say "never mind".', source); return 'again'; }
    const goal = pending.goal;
    const r = howtos.add(goal, p.steps);
    if (!r || r.error) { pending = null; say('I could not keep those steps: ' + ((r && r.error) || 'something went wrong') + '.', source); return 'cancelled'; }
    pending = null;
    taught = { goal, at: now() };
    log('teach: kept the steps for "' + clip(goal, 60) + '"');
    // The steps are said back, so a sentence that was not meant as steps is noticed at once.
    say('Got it: "' + clip(p.steps, 90) + '". Next time you ask me to ' + clip(goal.replace(/[.!?]+$/, ''), 70) + ', I will follow that. Say "forget that" if I got it wrong.', source);
    return 'taught';
  }

  function forgetLast(source) {
    if (!taught || now() - taught.at > FORGET_WINDOW_MS) { say(LINES.nothingToForget, source); return false; }
    const ok = howtos.forget(taught.goal);
    taught = null;
    say(ok ? LINES.forgot : LINES.nothingToForget, source);
    return ok;
  }

  function readWishes(source) {
    const all = howtos.wishes();
    if (!all.length) { say(LINES.noWishes, source); return; }
    const shown = all.slice(-5).reverse().map((w) => '"' + clip(w.text, 60) + '"');
    say('On your list: ' + shown.join('; ') + (all.length > 5 ? '; and ' + (all.length - 5) + ' more.' : '.') + ' Say one of them again and then "let me teach you".', source);
  }
  function readHowtos(source) {
    const all = howtos.list();
    if (!all.length) { say(LINES.noHowtos, source); return; }
    const shown = all.slice(-5).reverse().map((h) => '"' + clip(h.goal, 50) + '"');
    say('You taught me ' + all.length + (all.length === 1 ? ' task: ' : ' tasks: ') + shown.join('; ') + (all.length > 5 ? '; and more.' : '.'), source);
  }

  // Every ask passes here before it is routed. -> true when these words were about teaching (handled here).
  function intercept(text, source) {
    const t = String(text == null ? '' : text).trim();
    if (!t) return false;
    if (waiting()) {
      // While DASH waits for steps, a question about the list is still a question about the list.
      if (asksWishList(t)) { readWishes(source); return true; }
      return hear(t, source) !== null;
    }
    pending = null;
    if (FORGET_RE.test(t) && taught && now() - taught.at < FORGET_WINDOW_MS) { forgetLast(source); return true; }
    if (asksWishList(t)) { readWishes(source); return true; }
    if (asksHowtoList(t)) { readHowtos(source); return true; }
    // Only right after DASH was stuck: otherwise "let me show you how" is an ordinary sentence.
    if (stuck()) {
      if (OFFER_RE.test(t)) { start(source); return true; }
      if (KEEP_RE.test(t)) { keep(source); return true; }
    }
    return false;
  }

  return { start, keep, hear, intercept, forgetLast, waiting, cancel: () => { pending = null; }, get pending() { return waiting() ? pending.goal : null; } };
}

module.exports = { createTeach, LINES, TEACH_WINDOW_MS, CANT_FRESH_MS, FORGET_WINDOW_MS };
