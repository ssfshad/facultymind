'use strict';
// PLACES (live 2026-12-25): "go to C drive" opened Google Drive in the browser, "open documents" opened Word and
// "open downloads" went to the slow model. A drive or one of the PC's own folders is a place in File Explorer.
// Read by code from the whole sentence, before any app or site is matched. Only an order for the place itself:
// "open the report in my documents" and "save it to the D drive" are not this.
const fs = require('fs');

const POLITE = "(?:(?:hey|hi|ok|okay|so|um|uh|now|and|then|just|please|dash|can you|could you|would you|will you|let's|lets|i want to|i want you to)[\\s,]+)*";
const VERB = '(?:open(?: up)?|go(?: back)? to|goto|take me to|navigate to|switch to|show(?: me)?|bring up|pull up|launch|start|browse|explore)';
const TAIL = "(?:\\s+(?:in|on|with|using|from)\\s+(?:the\\s+|my\\s+)?(?:windows\\s+|file\\s+)?(?:explorer|pc|computer|laptop))?(?:[\\s,]+(?:please|now|for me|dash))*[\\s.!?]*$";
const ASK = new RegExp('^\\s*' + POLITE + VERB + '\\s+(?:up\\s+)?(?:the\\s+|my\\s+|a\\s+)*(.+?)' + TAIL, 'i');

// How the letter comes out of the speech engine. Only right in front of "drive" (or "disk").
const LETTER = { see: 'c', sea: 'c', si: 'c', cee: 'c', she: 'c', dee: 'd', de: 'd', the: 'd', ee: 'e', eff: 'f', ef: 'f', gee: 'g', jee: 'g', aitch: 'h' };
const DRIVE_A = /^(?:local\s+)?(?:disk\s+|drive\s+)?\(?([a-z]|see|sea|si|cee|she|dee|de|ee|eff|ef|gee|jee|aitch)\)?[\s:.-]*(?:drive|drives|disk|disc)$/i;
const DRIVE_B = /^(?:local\s+)?(?:drive|disk|disc)\s+([a-z])\s*:?$/i;

// "pictures" alone stays with the Photos app; "the pictures folder" is the folder.
const FOLDERS = [
  { name: 'Downloads', shell: 'shell:Downloads', re: /^(?:downloads?|download(?:s|ed)?\s+(?:folder|files))$/i },
  { name: 'Documents', shell: 'shell:Personal', re: /^(?:documents|documents?\s+folder)$/i },
  { name: 'Desktop', shell: 'shell:Desktop', re: /^desktop\s+folder$/i },
  { name: 'Pictures', shell: 'shell:My Pictures', re: /^pictures?\s+folder$/i },
  { name: 'Music', shell: 'shell:My Music', re: /^music\s+folder$/i },
  { name: 'Videos', shell: 'shell:My Video', re: /^videos?\s+folder$/i },
  { name: 'Recycle Bin', shell: 'shell:RecycleBinFolder', re: /^(?:recycle|recycling)\s+bin$|^trash(?:\s+(?:can|bin))?$/i },
];

const folderApp = (f) => ({ key: 'place_' + f.name.toLowerCase().replace(/\W+/g, '_'), name: f.name, appId: f.shell, describe: f.name, place: true });

function driveExists(letter) { try { return fs.existsSync(letter + ':\\'); } catch (_) { return false; } }

// -> null (not a place) | { app } | { missing: 'Z drive' }
function placeAsk(text, { exists = driveExists } = {}) {
  const m = ASK.exec(String(text || '').replace(/[’]/g, "'"));
  if (!m) return null;
  const what = m[1].trim().replace(/\s+/g, ' ');
  // "open the drive" is no letter: ASK already took "the" off, so what is left is only "drive".
  const d = DRIVE_A.exec(what) || DRIVE_B.exec(what);
  if (d) {
    const said = d[1].toLowerCase(), letter = (LETTER[said] || said).toUpperCase();
    const name = letter + ' drive';
    if (!exists(letter)) return { missing: name };
    return { app: { key: 'place_drive_' + letter.toLowerCase(), name, appId: 'dir:' + letter + ':\\', describe: name, place: true } };
  }
  const f = FOLDERS.find((x) => x.re.test(what));
  return f ? { app: folderApp(f) } : null;
}

module.exports = { placeAsk, FOLDERS };
