'use strict';
// DASH-IDENTITY: who DASH is and who it talks to. One block, used by every model prompt DASH
// sends (typed chat, voice, Hands, Guide, screen answers: src/llm.js adds it at the one place all
// of them pass) and by FacultyMind's own chat prompt (src/modules/ai/model-router.js).
// The same words go to the local model and to a cloud one, and they carry no student data.
//
// Also here: the teacher's default name, the TTS-only respelling of it, and the STT
// normalisation of how a speech engine mishears it. The spoken respelling is never shown on screen.

const TEACHER = { full: 'Shihan Fardin', first: 'Shihan' };

const IDENTITY_MARK = 'I am DASH, the assistant inside FacultyMind';
const IDENTITY_TEXT =
  IDENTITY_MARK + ', a Windows desktop app for university teachers (built by Shad, DIU). ' +
  'I help with: Bloom\'s levels and question to CLO mapping, ShadSync OBE attainment and BAETE reports, Syllabus Doctor, ' +
  'the schedule and reminders, Email (filters, search, reply drafts sent only after approval), the encrypted Local Vault, ' +
  'the DIU/BLC portals, and I can open apps, files and websites on the PC. ' +
  'Student names and IDs never leave this laptop.';

// The block a prompt carries. firstName: how the person is addressed (their saved name, else the default).
function identityBlock(firstName) {
  const n = String(firstName || '').trim().split(/\s+/)[0] || TEACHER.first;
  return IDENTITY_TEXT + ' The teacher I talk to is ' + n + '; I address them as ' + n + '.';
}

// How the person is addressed right now (set once by the main process: their saved first name).
let nameProvider = () => '';
function setNameProvider(fn) { nameProvider = typeof fn === 'function' ? fn : () => ''; }
function currentName() { try { return String(nameProvider() || '').trim().split(/\s+/)[0] || TEACHER.first; } catch (_) { return TEACHER.first; } }

// Prefix a system prompt with the identity block, once. Nothing added when it is already there.
function withIdentity(system, firstName) {
  const s = system == null ? '' : String(system);
  if (s.includes(IDENTITY_MARK)) return s;
  return identityBlock(firstName || currentName()) + (s ? '\n\n' + s : '');
}

// ---- spoken (TTS) ----
// Kokoro's English G2P (espeak) reads "Shihan" as "shih-an" and "Fardin" as "far-din". The respelling
// is for the synthesizer only; on-screen text stays as written. Idempotent: the respelt words
// match neither pattern.
const SPOKEN = [[/\bShihan\b/g, 'Sheehaan'], [/\bFardin\b/g, 'Fardeen']];
function forSpeech(text) {
  let s = String(text == null ? '' : text);
  for (const [re, to] of SPOKEN) s = s.replace(re, to);
  return s;
}

// ---- heard (STT) ----
// How Parakeet / Whisper write the name. Whole names first, then each half alone.
const FIRST = '(?:shi+h?a+n|she+h?a+n|she+\\s?han|shi+\\s?han|shee+\\s?haan)';
const LAST = '(?:far+d[ie]+n|far+d[ie]+ne|far+deen|fardean|farden)';
const FULL_RE = new RegExp('\\b' + FIRST + '\\s+' + LAST + '\\b', 'gi');
const FIRST_RE = new RegExp('\\b' + FIRST + '\\b', 'gi');
const LAST_RE = new RegExp('\\b' + LAST + '\\b', 'gi');
function fixHeardName(text) {
  const t = String(text == null ? '' : text);
  if (!/(shi|she|shee)\s?h?a+n|far+d/i.test(t)) return t;
  return t.replace(FULL_RE, TEACHER.full).replace(FIRST_RE, TEACHER.first).replace(LAST_RE, 'Fardin');
}

// ---- seed ----
// First run: the teacher's name is Shihan Fardin until they say or type another one. It goes into
// DASH's own memory (src/memory.js, key name.full, source 'default' which ranks below anything the
// person adds), once: `imports.default` records that it was done, so forgetting it sticks.
function seedName(memory) {
  try {
    if (memory.best('name.full') || memory.best('name.first')) return false;
    if (memory.panel().imports.default) return false;
    memory.merge('default', [['name.full', TEACHER.full]]);
    memory.save();
    return true;
  } catch (_) { return false; }
}

module.exports = { setNameProvider, currentName, TEACHER,IDENTITY_TEXT, IDENTITY_MARK, identityBlock, withIdentity, forSpeech, fixHeardName, seedName };
