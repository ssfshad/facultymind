// Master switches for DASH features that Shad has turned off for good.
//
// GUIDE_ENABLED = false (Shad, 2026-12-09): DASH never shows where an icon is,
// never points, never draws the cursor, arrow, highlight or "knot" at a control,
// never walks the person through where to click, and never runs the first-run
// tour or any "tutorial" overlay. The code stays (project rule: never delete
// working code without Shad's explicit instruction) but every entry point asks
// this module first. It is a constant on purpose: not a setting, not an env
// var, not user-toggleable. Turning it on again is a code change Shad makes.
//
// What stays: Answer (plain words, including "what is on my screen" answers
// read from a screenshot), Hands (does the task itself), voice, dictation,
// ordinary button tooltips.
'use strict';

const GUIDE_ENABLED = false;

// Modes the person may pick or have saved. A saved 'guide' falls back.
const MODES = Object.freeze(GUIDE_ENABLED ? ['answer', 'guide', 'hands'] : ['answer', 'hands']);

function modeAllowed(mode) { return MODES.includes(String(mode || '').toLowerCase()); }
// A saved mode that is no longer offered becomes Answer (Hands when it was on).
function normalizeMode(mode, handsOn) {
  const m = String(mode || '').toLowerCase();
  if (MODES.includes(m)) return m;
  return handsOn ? 'hands' : 'answer';
}

// The overlay channels that draw a pointer, a circle or a step on the screen.
// Hands' own "I am about to click here" marker (task 'hands') is not one of them.
const POINTER_CHANNELS = Object.freeze(['guide:target', 'guide:circle', 'guide:update']);
function dropsChannel(channel, data) {
  if (GUIDE_ENABLED) return false;
  if (!POINTER_CHANNELS.includes(channel)) return false;
  return !(data && data.task === 'hands');
}

// What a how-do-I ask gets instead of a walkthrough: steps in words, no pointer.
const STEPS_IN_WORDS_SYSTEM = [
  'You are DASH, FacultyMind\'s assistant. The user asked where something is or how to do something on their screen.',
  'You cannot see their screen and you never point at anything. Answer in plain words: the steps in order, at most five, each one short sentence naming the menu, button or key by its label.',
  'No markdown, no symbols that sound odd read aloud. If you are not sure of the exact place in their app, say what you would look for instead of guessing.',
].join('\n');

module.exports = { GUIDE_ENABLED, MODES, modeAllowed, normalizeMode, POINTER_CHANNELS, dropsChannel, STEPS_IN_WORDS_SYSTEM };
