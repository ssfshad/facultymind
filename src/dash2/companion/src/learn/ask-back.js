'use strict';
// ASK-BACK (Shad, 2026-12-25: "if it doesn't understand, ask me the task again"). A short spoken order whose name is
// not an app, a site, a folder or a FacultyMind screen used to be opened as the nearest-sounding app ("open slack"
// opened Clock) or handed to the slow model with "Sure, doing that". Now DASH says what it heard and asks.
// Pure: no windows, no speech. Things on the screen ("open the first video", "open it") are not names: Hands has those.
const { soundsLike, similarity: spell } = require('../reflex/soundslike');
const { placeAsk } = require('../reflex/places');
const { SITES } = require('../reflex/router');
const { siteNamed } = require('../reflex/rules');

const LEAD = /^\s*(?:(?:hey|hi|ok|okay|so|um|uh|now|please|dash|can you|could you)[\s,]+)*/i;
const OPEN = /^(?:open(?: up)?|go to|launch|start|take me to|switch to|bring up|pull up)\s+(?:the\s+|my\s+|a\s+|an\s+)*(.+?)(?:\s+(?:app|please|now|for me))*[\s.!?]*$/i;
const ON_SCREEN = /\b(?:it|this|that|these|those|here|first|second|third|fourth|fifth|last|next|previous|number|one|two|three|any|new|video|link|tab|result|button|message|e-?mails?|image|picture|photo|file|folder|document|page|menu|icon|article|post|song|channel|profile|chat|window|settings?|incognito|private)\b/i;

const SURE = 0.78;      // from here the name is close enough to be opened without asking ("breve" -> Brave is 0.8)
const MAYBE = 0.5;      // from here it is worth offering

/**
 * @param {string} text  what was heard
 * @param {object} o     apps: the catalog; names: other things that can be opened ('ShadSync', 'YouTube'...);
 *                       isKnown(name): an exact name of an app or a site
 * @returns null (nothing to ask) | { heard, options: ['open Brave'] } (options may be empty: "say it again")
 */
function askBack(text, { apps = [], names = [], isKnown = () => false } = {}) {
  const t = String(text || '').replace(LEAD, '').trim();
  const m = OPEN.exec(t);
  if (!m) return null;
  const what = m[1].trim();
  const words = what.split(/\s+/);
  if (words.length > 3 || ON_SCREEN.test(what) || /[./\\:@\d]/.test(what) || isKnown(what)) return null;
  if (/\b(?:and|then|in|on|with|for|from|to|of)\b/i.test(what)) return null;
  if (placeAsk(t) || siteNamed(what, Object.keys(SITES))) return null;      // a drive, a folder or a site: it opens
  const app = soundsLike('open ' + what, apps);
  if (app && app.score >= SURE) return null;
  const sq = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const scored = new Map();
  const add = (name, score) => { if (score >= MAYBE && score > (scored.get(name) || 0)) scored.set(name, score); };
  if (app) add(app.app.name, app.score);
  for (const n of names) add(n, spell(what, n));
  for (const a of apps) add(a.name, spell(what, a.name));
  const options = [...scored].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).slice(0, 2).map(([n]) => 'open ' + n);
  // Two or three words that sound like nothing here may be a task Hands can do ("open bluetooth devices").
  if (!options.length && !(words.length === 1 && sq(what).length <= 5)) return null;
  return { heard: t.replace(/[\s.!?]+$/, ''), options };
}

const YES = /^\W*(?:yes|yeah|yep|yup|ya|sure|correct|right|exactly|do it|please do|yes please|that(?:'s| is) (?:it|right)|haa?n?|ji)\W*$/i;
const NO = /^\W*(?:no|nope|nah|not that|none|neither|wrong|na)\W*$/i;

// Is `second` the same order said again? It starts with the same verb ("open white" / "open Word"), or sounds much like it.
function sayingItAgain(first, second, similarity = spell) {
  const w = (s) => String(s || '').replace(LEAD, '').toLowerCase().replace(/[^a-z' ]+/g, ' ').trim();
  const a = w(first), b = w(second);
  if (!a || !b) return false;
  return (OPEN.test(a) && OPEN.test(b)) || similarity(a, b) >= 0.6;
}

module.exports = { sayingItAgain, askBack, YES, NO, SURE };
