'use strict';
// Voice calibration (idea 3): a few minutes of saying the phrases DASH hears most. For each one, what the speech
// engine wrote is compared with what was meant; every near miss becomes a learned pair (heard-fixes.js), so the
// engine's habits with THIS voice are known before they cost a failed command. Stored on this PC only.
const BASE = [
  'open notepad', 'open chrome', 'open the file explorer', 'close the file explorer', 'close this window', 'new tab', 'close tab',
  'next tab', 'minimize this window', 'maximize this window', 'snap this window left', 'snap this window right',
  'open downloads', 'open documents', 'search for weather today', 'open youtube', 'scroll down', 'scroll up',
  'click the search bar', 'type hello world', 'copy this file to downloads', 'rename this file', 'make a folder called projects',
  'undo that', 'what is on my screen', 'where is the start button', 'show me the taskbar', 'point out the search box',
  'go to settings', 'take a screenshot', 'volume up', 'volume down', 'mute', 'play music', 'pause', 'save this file',
  'select all', 'find my invoice', 'open a new document', 'stop',
];
// DEMO-CAL (Shad, 2026-12-11, widened 2026-12-25): FacultyMind's own names and the demo's commands come first, so
// the engine's habits with THIS voice are known for exactly the commands that will be said on stage.
const DEMO = [
  'open ShadSync', "open Bloom's engine", 'open CLO mapper', 'open syllabus doctor', 'open my vault', 'open my email',
  'what is my schedule today', 'show the weak CLOs for ICE2341', 'export the BAETE report', 'open my last question paper',
  'remind me at 3 pm to submit the marks', 'did any new email come', 'reply to the last email',
  'open brave', 'go to youtube', 'click on the first video', 'copy the video link', 'save it in the vault',
  'open file explorer', 'close file explorer', 'go to C drive', 'open downloads', 'open google and search pizzaburg near daffodil university',
  'what is on my screen', 'scroll down', 'new tab', 'minimize this window', 'close this window',
];
const norm = (s) => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// Is this an ask to start calibration? The plain words, or a close mishearing of them. Short sentences only, and
// "calibrate" alone is enough. similarity: (a, b) -> 0..1.
const ASK_RE = /^(?:please\s+)?(?:(?:start|begin|do|run|let's|lets)\s+)?(?:(?:calibrat(?:e|ing)|train|tune)\s+(?:my|the)\s+voice|voice\s+calibration|calibrat(?:e|ion)|calibration\s+mode)\W*$/i;
const ASK_PHRASES = ['calibrate my voice', 'voice calibration', 'start voice calibration', 'start calibration', 'calibration', 'calibrate'];
function asksForCalibration(text, similarity) {
  const t = String(text || '').trim();
  if (!t) return false;
  if (ASK_RE.test(t)) return true;
  const n = t.split(/\s+/).length;
  if (!similarity || n > 5) return false;
  const k = norm(t);
  return ASK_PHRASES.some((p) => similarity(k, p) >= 0.62);
}
// What this person's engine has been heard writing for the calibration command (seeded once into heard-fixes).
// Nothing is seeded: a wrong guess here once turned "Anthropic" into a calibration request. Only the person's own
// words ("no, I said ...", a confirmed yes) teach a pair.
const SEED_PAIRS = [];

// TWICE (Shad, 2026-12-25: "if it doesn't understand, ask me again"): a line that did not come out as itself is asked for
// once more, so two ways the engine writes it are learned, or a slip of the tongue is replaced by a good take.
// same(heard, expected): the words differ but DASH already does the right thing with them: nothing to learn.
// extra: names specific to this person ("open brave", "open physics notes folder") go first.
function createCalibration({ extra = [], similarity, max = DEMO.length, same = () => false } = {}) {
  const list = [];
  for (const p of DEMO.concat(extra, BASE)) { const k = norm(p); if (k && !list.some((x) => norm(x) === k)) list.push(p); if (list.length >= max) break; }
  let i = 0, takes = 0;
  const results = [];
  return {
    total: list.length,
    current: () => (i < list.length ? { text: list[i], n: i + 1, of: list.length } : null),
    // text: what the engine wrote. -> { expected, heard, exact, pair }
    hear(text) {
      const expected = list[i]; if (expected == null) return null;
      let exact = norm(text) === norm(expected);
      if (!exact) { try { exact = same(String(text), expected) === true; } catch (_) { exact = false; } }
      takes++;
      const sim = similarity ? similarity(norm(text), norm(expected)) : 0;
      const pair = !exact && sim >= 0.45 ? { heard: String(text).trim().replace(/[.!?]+$/, ''), meant: expected } : null;
      const again = !exact && takes < 2;
      const r = { expected, heard: String(text).trim(), exact, pair, sim, again };
      if (!again) { results.push(r); i++; takes = 0; }
      return r;
    },
    skip() { if (i < list.length) { results.push({ expected: list[i], skipped: true }); i++; takes = 0; } },
    done: () => i >= list.length,
    summary() {
      const heard = results.filter((r) => !r.skipped);
      return { heard: heard.length, exact: heard.filter((r) => r.exact).length, pairs: heard.filter((r) => r.pair).length, skipped: results.length - heard.length, of: list.length };
    },
  };
}

module.exports = { createCalibration, asksForCalibration, SEED_PAIRS, BASE, DEMO };
