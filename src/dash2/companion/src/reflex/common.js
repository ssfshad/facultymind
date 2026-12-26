'use strict';
// Built-in fast commands: what most people say to a computer, ready from the first minute, with no model and no
// learning needed. Pure (no Electron, no timers), so it is tested on its own (test/common-commands.test.js).
//
//   commonKey(text)    "select all", "reload", "show desktop", "task manager"  -> a key combination
//   spokenKeys(text)   "use keyboard windows d", "press shift tab"             -> a key combination, said in words
//   sideBySide(text)   "put brave and notepad side by side"                    -> the two windows to place
//   closeTarget(text)  "close brave", "close this window"                      -> the app named, or null (= the front one)
//   fixCommonHeard()   the usual ways a speech engine garbles these commands, and near-misses of the command verbs
//
// Every phrase has to be the WHOLE sentence (after "please", "hey dash" and the like), so a longer sentence that
// merely contains a command word is never taken for one.

const VK = { WIN: 0x5B, CTRL: 0x11, SHIFT: 0x10, ALT: 0x12, TAB: 0x09, ENTER: 0x0D, ESC: 0x1B, SPACE: 0x20, BACKSPACE: 0x08, DELETE: 0x2E,
  HOME: 0x24, END: 0x23, PGUP: 0x21, PGDN: 0x22, LEFT: 0x25, UP: 0x26, RIGHT: 0x27, DOWN: 0x28, PLUS: 0xBB, MINUS: 0xBD, COMMA: 0xBC,
  PERIOD: 0xBE, SLASH: 0xBF, PRTSC: 0x2C };
const L = (c) => c.toUpperCase().charCodeAt(0);              // a letter or digit key
const F = (n) => 0x6F + n;                                    // F1..F12

const POLITE_RE = /^(?:(?:hey|ok|okay|so|um|uh|please|dash|can you|could you|would you|will you|lets|let's|now|just|go ahead and)[\s,]+)*/i;
const TAIL_RE = /(?:[\s,]+(?:please|for me|thanks|thank you|now|real quick|quickly|again))*[\s.!?]*$/i;
const norm = (s) => String(s || '').toLowerCase().replace(/[’]/g, "'").replace(POLITE_RE, '').replace(TAIL_RE, '').replace(/[^a-z0-9' +]+/g, ' ').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------------------- one to five word commands
// [phrases, chord, what it is]. Things that already have their own quick command (new tab, close tab, next tab,
// snap left/right, maximize, minimize, volume, mute, play, screenshot) are not repeated here.
const KEYS = [
  // browser and pages
  [['new window'], [VK.CTRL, L('n')], 'New window'],
  [['private window', 'incognito window', 'new private window', 'new incognito window', 'incognito'], [VK.CTRL, VK.SHIFT, L('n')], 'Private window'],
  [['reopen tab', 'reopen the tab', 'restore tab', 'reopen closed tab', 'reopen last tab', 'undo close tab', 'bring back the tab', 'bring back tab'], [VK.CTRL, VK.SHIFT, L('t')], 'Reopen tab'],
  [['previous tab', 'last tab', 'tab left', 'back a tab', 'go to the previous tab', 'go to previous tab', 'tab back'], [VK.CTRL, VK.SHIFT, VK.TAB], 'Previous tab'],
  [['refresh', 'reload', 'refresh page', 'reload page', 'refresh the page', 'reload the page', 'refresh this', 'reload this'], [F(5)], 'Refresh'],
  [['hard refresh', 'hard reload', 'force refresh', 'force reload'], [VK.CTRL, F(5)], 'Hard refresh'],
  // ("go back" and "go home" already move DASH's own pill back home, so they are not browser commands.)
  [['back', 'page back', 'browser back', 'go back a page', 'navigate back', 'back a page'], [VK.ALT, VK.LEFT], 'Back'],
  [['go forward', 'forward', 'page forward'], [VK.ALT, VK.RIGHT], 'Forward'],
  [['home page', 'browser home', 'go to the home page'], [VK.ALT, VK.HOME], 'Home page'],
  [['address bar', 'focus address bar', 'select address bar', 'url bar', 'go to address bar'], [VK.CTRL, L('l')], 'Address bar'],
  [['find', 'find on page', 'find in page', 'search page', 'search this page', 'search in page', 'find on this page'], [VK.CTRL, L('f')], 'Find'],
  [['bookmark', 'bookmark this', 'bookmark page', 'bookmark this page', 'add bookmark', 'save bookmark'], [VK.CTRL, L('d')], 'Bookmark'],
  [['history', 'browser history', 'open history', 'show history'], [VK.CTRL, L('h')], 'History'],
  [['downloads page', 'browser downloads', 'show downloads'], [VK.CTRL, L('j')], 'Downloads'],
  [['zoom in', 'bigger', 'make it bigger', 'make bigger', 'increase zoom'], [VK.CTRL, VK.PLUS], 'Zoom in'],
  [['zoom out', 'smaller', 'make it smaller', 'make smaller', 'decrease zoom'], [VK.CTRL, VK.MINUS], 'Zoom out'],
  [['reset zoom', 'normal zoom', 'zoom reset', 'actual size', 'default zoom', 'zoom to normal', 'hundred percent'], [VK.CTRL, L('0')], 'Reset zoom'],
  [['print', 'print this', 'print page', 'print this page', 'print it'], [VK.CTRL, L('p')], 'Print'],
  [['developer tools', 'dev tools', 'inspect', 'inspect element', 'open dev tools', 'open developer tools'], [F(12)], 'Developer tools'],
  [['view source', 'page source'], [VK.CTRL, L('u')], 'View source'],
  [['browser full screen', 'full screen browser', 'f eleven'], [F(11)], 'Full screen'],
  // reading and moving around
  [['scroll down', 'page down', 'down a page', 'next screen'], [VK.PGDN], 'Page down'],
  [['scroll up', 'page up', 'up a page', 'previous screen'], [VK.PGUP], 'Page up'],
  [['scroll to top', 'go to top', 'top of page', 'top of the page', 'scroll to the top', 'jump to top', 'to the top'], [VK.CTRL, VK.HOME], 'Top'],
  [['scroll to bottom', 'go to bottom', 'bottom of page', 'bottom of the page', 'scroll to the bottom', 'jump to bottom', 'to the bottom'], [VK.CTRL, VK.END], 'Bottom'],
  [['beginning of line', 'start of line', 'home key'], [VK.HOME], 'Home'],
  [['end of line', 'end key'], [VK.END], 'End'],
  // editing (in whatever app is in front)
  [['select all', 'select everything', 'highlight all', 'highlight everything'], [VK.CTRL, L('a')], 'Select all'],
  [['copy', 'copy that', 'copy this', 'copy it', 'copy selection', 'copy selected'], [VK.CTRL, L('c')], 'Copy'],
  [['cut', 'cut that', 'cut this', 'cut it', 'cut selection'], [VK.CTRL, L('x')], 'Cut'],
  [['paste', 'paste that', 'paste it', 'paste here', 'paste this'], [VK.CTRL, L('v')], 'Paste'],
  [['paste plain', 'paste as text', 'paste plain text', 'paste without formatting', 'paste text only'], [VK.CTRL, VK.SHIFT, L('v')], 'Paste as plain text'],
  [['redo', 'redo that', 'redo it', 'redo this'], [VK.CTRL, L('y')], 'Redo'],
  [['undo typing', 'undo text', 'undo edit', 'undo last edit', 'control z'], [VK.CTRL, L('z')], 'Undo'],
  [['save', 'save file', 'save this', 'save it', 'save document', 'save the file', 'save changes'], [VK.CTRL, L('s')], 'Save'],
  [['save as', 'save as new', 'save a copy'], [VK.CTRL, VK.SHIFT, L('s')], 'Save as'],
  [['bold', 'make it bold', 'make bold', 'bold this', 'bold that'], [VK.CTRL, L('b')], 'Bold'],
  [['italic', 'italics', 'make it italic', 'make italic', 'italic this'], [VK.CTRL, L('i')], 'Italic'],
  [['underline', 'make it underlined', 'underline this', 'underline that'], [VK.CTRL, L('u')], 'Underline'],
  [['new file', 'new document', 'new doc', 'new note'], [VK.CTRL, L('n')], 'New'],
  [['open file', 'open dialog', 'open a file', 'open document'], [VK.CTRL, L('o')], 'Open file'],
  [['select line', 'select the line'], [VK.HOME, VK.SHIFT, VK.END], 'Select line'],
  [['delete word', 'delete the word', 'delete previous word'], [VK.CTRL, VK.BACKSPACE], 'Delete word'],
  [['backspace', 'delete last', 'delete previous', 'delete that character'], [VK.BACKSPACE], 'Backspace'],
  [['enter', 'press enter', 'hit enter', 'return', 'press return'], [VK.ENTER], 'Enter'],
  [['escape', 'press escape', 'cancel', 'cancel that', 'press esc', 'esc'], [VK.ESC], 'Escape'],
  [['tab', 'press tab', 'next field', 'next box'], [VK.TAB], 'Tab'],
  [['previous field', 'previous box', 'field back', 'shift tab'], [VK.SHIFT, VK.TAB], 'Shift+Tab'],
  [['space', 'press space', 'spacebar', 'press spacebar'], [VK.SPACE], 'Space'],
  [['arrow up', 'press up', 'up arrow', 'go up'], [VK.UP], 'Up'],
  [['arrow down', 'press down', 'down arrow', 'go down'], [VK.DOWN], 'Down'],
  [['arrow left', 'press left', 'left arrow', 'go left'], [VK.LEFT], 'Left'],
  [['arrow right', 'press right', 'right arrow', 'go right'], [VK.RIGHT], 'Right'],
  [['rename', 'rename this', 'rename it', 'rename file', 'rename selected'], [F(2)], 'Rename'],
  [['properties', 'show properties', 'file properties'], [VK.ALT, VK.ENTER], 'Properties'],
  [['up a folder', 'go up a folder', 'parent folder', 'folder up', 'up one level'], [VK.ALT, VK.UP], 'Up one folder'],
  [['new folder', 'make a new folder', 'create a folder', 'create new folder'], [VK.CTRL, VK.SHIFT, L('n')], 'New folder'],
  [['refresh folder', 'refresh explorer'], [F(5)], 'Refresh'],
  // windows and the desktop
  [['show desktop', 'desktop', 'minimize all', 'minimize everything', 'minimize all windows', 'hide all windows', 'go to desktop', 'go to the desktop', 'open desktop', 'open the desktop', 'show the desktop', 'clear the screen', 'clear screen'], [VK.WIN, L('d')], 'Show desktop'],
  [['switch window', 'switch windows', 'switch app', 'switch apps', 'next window', 'next app', 'other window', 'previous window', 'last window', 'alt tab', 'swap windows', 'change window', 'change app'], [VK.ALT, VK.TAB], 'Switch window'],
  [['task view', 'all windows', 'overview', 'show all windows', 'window overview', 'show windows', 'mission control'], [VK.WIN, VK.TAB], 'Task view'],
  [['task manager', 'open task manager', 'show task manager'], [VK.CTRL, VK.SHIFT, VK.ESC], 'Task manager'],
  [['lock', 'lock screen', 'lock computer', 'lock the computer', 'lock my computer', 'lock pc', 'lock the pc', 'lock it'], [VK.WIN, L('l')], 'Lock'],
  [['emoji', 'emoji picker', 'emojis', 'open emoji', 'insert emoji'], [VK.WIN, VK.PERIOD], 'Emoji picker'],
  [['clipboard history', 'show clipboard', 'open clipboard', 'clipboard'], [VK.WIN, L('v')], 'Clipboard history'],
  [['start menu', 'open start menu', 'start', 'windows menu', 'open start', 'windows key', 'press windows key'], [VK.WIN], 'Start menu'],
  [['windows search', 'search windows', 'search computer', 'search my computer', 'search pc', 'search this pc'], [VK.WIN, L('s')], 'Search'],
  [['snip', 'snip screen', 'screen snip', 'snipping', 'snip tool', 'capture area', 'capture part of screen', 'screenshot area', 'area screenshot'], [VK.WIN, VK.SHIFT, L('s')], 'Screen snip'],
  [['run dialog', 'open run', 'run command', 'open run dialog'], [VK.WIN, L('r')], 'Run'],
  [['new desktop', 'new virtual desktop', 'add desktop', 'create desktop'], [VK.WIN, VK.CTRL, L('d')], 'New desktop'],
  [['next desktop', 'desktop right', 'virtual desktop right', 'switch desktop'], [VK.WIN, VK.CTRL, VK.RIGHT], 'Next desktop'],
  [['previous desktop', 'desktop left', 'virtual desktop left', 'last desktop'], [VK.WIN, VK.CTRL, VK.LEFT], 'Previous desktop'],
  [['project screen', 'projector', 'display mode', 'second screen', 'duplicate screen', 'extend screen'], [VK.WIN, L('p')], 'Project'],
  [['notifications', 'show notifications', 'notification center', 'open notifications'], [VK.WIN, L('n')], 'Notifications'],
  [['quick settings', 'show quick settings', 'wifi menu'], [VK.WIN, L('a')], 'Quick settings'],
  [['widgets', 'show widgets', 'open widgets'], [VK.WIN, L('w')], 'Widgets'],
  [['voice typing', 'start voice typing', 'windows dictation'], [VK.WIN, L('h')], 'Voice typing'],
  [['magnifier', 'zoom screen', 'screen zoom in'], [VK.WIN, VK.PLUS], 'Magnifier'],
  [['game bar', 'open game bar', 'record screen', 'screen record'], [VK.WIN, L('g')], 'Game bar'],
];

const KEY_MAP = new Map();
for (const [phrases, chord, label] of KEYS) for (const p of phrases) { const k = norm(p); if (k && !KEY_MAP.has(k)) KEY_MAP.set(k, { chord, label }); }

// ---------------------------------------------------------------------------------------- "use keyboard windows d"
const SKIP = new Set(['plus', 'and', 'then', 'key', 'keys', 'the', 'a', 'with', '+', 'button', 'together']);
const WORDS = {
  windows: VK.WIN, window: VK.WIN, win: VK.WIN, start: VK.WIN, super: VK.WIN, command: VK.WIN,
  control: VK.CTRL, ctrl: VK.CTRL, ctl: VK.CTRL, alt: VK.ALT, option: VK.ALT, shift: VK.SHIFT,
  tab: VK.TAB, enter: VK.ENTER, return: VK.ENTER, escape: VK.ESC, esc: VK.ESC, space: VK.SPACE, spacebar: VK.SPACE,
  backspace: VK.BACKSPACE, delete: VK.DELETE, del: VK.DELETE, home: VK.HOME, end: VK.END,
  pageup: VK.PGUP, pagedown: VK.PGDN, printscreen: VK.PRTSC, prtsc: VK.PRTSC,
  up: VK.UP, down: VK.DOWN, left: VK.LEFT, right: VK.RIGHT, arrowup: VK.UP, arrowdown: VK.DOWN, arrowleft: VK.LEFT, arrowright: VK.RIGHT,
  equals: VK.PLUS, minus: VK.MINUS, dash: VK.MINUS, comma: VK.COMMA, period: VK.PERIOD, dot: VK.PERIOD, slash: VK.SLASH,
  zero: L('0'), one: L('1'), two: L('2'), three: L('3'), four: L('4'), five: L('5'), six: L('6'), seven: L('7'), eight: L('8'), nine: L('9'),
};
// How a speech engine writes the letter names.
const LETTER_NAMES = { ay: 'a', bee: 'b', be: 'b', sea: 'c', see: 'c', dee: 'd', gee: 'g', aitch: 'h', eye: 'i', jay: 'j', kay: 'k', el: 'l', em: 'm', en: 'n', oh: 'o', pee: 'p', queue: 'q', cue: 'q', are: 'r', ess: 's', tea: 't', tee: 't', you: 'u', vee: 'v', ex: 'x', why: 'y', zee: 'z', eff: 'f', double: 'w' };
const MODS = new Set([VK.WIN, VK.CTRL, VK.ALT, VK.SHIFT]);
const KEY_LABEL = (() => { const m = new Map([[VK.WIN, 'Windows'], [VK.CTRL, 'Ctrl'], [VK.ALT, 'Alt'], [VK.SHIFT, 'Shift'], [VK.TAB, 'Tab'], [VK.ENTER, 'Enter'], [VK.ESC, 'Esc'], [VK.SPACE, 'Space'], [VK.BACKSPACE, 'Backspace'], [VK.DELETE, 'Delete'], [VK.HOME, 'Home'], [VK.END, 'End'], [VK.PGUP, 'Page Up'], [VK.PGDN, 'Page Down'], [VK.LEFT, 'Left'], [VK.UP, 'Up'], [VK.RIGHT, 'Right'], [VK.DOWN, 'Down'], [VK.PLUS, '+'], [VK.MINUS, '-'], [VK.COMMA, ','], [VK.PERIOD, '.'], [VK.SLASH, '/'], [VK.PRTSC, 'PrtSc']]); for (let n = 1; n <= 12; n++) m.set(F(n), 'F' + n); return m; })();
const labelOf = (chord) => chord.map((v) => KEY_LABEL.get(v) || String.fromCharCode(v)).join('+');

const SAID_KEYS = /^(?:use (?:the )?(?:keyboard|keys?|hotkey|shortcut)(?: shortcut| combination| combo)?|keyboard(?: shortcut| combo)?|hotkey|shortcut|key combo|press|hit|push)\s+(?:the )?(.+)$/i;

// "windows d" -> [WIN, D]. Strict: every word must be a key, or it is not a key command at all. -> { chord, label } | null
function parseKeyWords(body) {
  let t = String(body || '').toLowerCase().replace(/[.,!?;]+/g, ' ').replace(/\+/g, ' plus ');
  t = t.replace(/\bpage\s*up\b/g, 'pageup').replace(/\bpage\s*down\b/g, 'pagedown').replace(/\bprint\s*screen\b/g, 'printscreen')
    .replace(/\b(up|down|left|right)\s+arrow\b/g, 'arrow$1').replace(/\barrow\s+(up|down|left|right)\b/g, 'arrow$1')
    .replace(/\bf\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})\b/g, (m, n) => 'f' + ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 }[n] || n))
    .replace(/\bdouble\s+(?:you|u)\b/g, 'w').replace(/\bcontrol\s+key\b/g, 'control').replace(/\bwindows\s+key\b/g, 'windows').replace(/\bfunction\s+(\d{1,2})\b/g, 'f$1');
  const mods = [], rest = [];
  for (const raw of t.split(/\s+/).filter(Boolean)) {
    if (SKIP.has(raw)) continue;
    let vk;
    if (/^f(?:[1-9]|1[0-2])$/.test(raw)) vk = F(Number(raw.slice(1)));
    else if (Object.prototype.hasOwnProperty.call(WORDS, raw)) vk = WORDS[raw];
    else if (/^[a-z0-9]$/.test(raw)) vk = L(raw);
    else if (LETTER_NAMES[raw]) vk = L(LETTER_NAMES[raw]);
    else return null;
    if (MODS.has(vk)) { if (!mods.includes(vk)) mods.push(vk); } else rest.push(vk);
  }
  const chord = mods.concat(rest);
  if (!chord.length || chord.length > 4) return null;
  if (!rest.length && !(mods.length === 1 && mods[0] === VK.WIN)) return null;     // "control" alone is not a shortcut
  if (rest.length > 2) return null;
  return { chord, label: labelOf(chord) };
}
function spokenKeys(text) {
  const t = String(text || '').trim().replace(POLITE_RE, '').replace(/[.!?]+$/, '');
  const m = SAID_KEYS.exec(t);
  return m ? parseKeyWords(m[1]) : null;
}
function commonKey(text) {
  const e = KEY_MAP.get(norm(text));
  return e ? { chord: e.chord.slice(), label: e.label } : null;
}
// Combinations that cannot be undone, or reach what a voice should not: never sent.
function refusedChord(chord) {
  const has = (v) => chord.includes(v);
  if (has(VK.DELETE) && has(VK.SHIFT)) return 'Shift+Delete deletes for good';
  if (has(VK.DELETE) && has(VK.CTRL) && has(VK.ALT)) return 'that is the security screen';
  return null;
}
// The key combination for a sentence, said either way. -> { chord, label } | null
function keysFor(text) { return spokenKeys(text) || commonKey(text); }

// ---------------------------------------------------------------------------------------- side by side
const GENERIC = /^(?:this|that|it|current|the current|this one|that one|the other|other|another|window|app)(?:\s+(?:window|app|one))?$/i;
const cleanName = (s) => {
  const t = String(s || '').replace(/^(?:the|my|a)\s+/i, '').replace(/\s+(?:window|app|application|program|browser)$/i, '').replace(/[.!?,]+$/g, '').trim();
  return !t || GENERIC.test(t) ? null : t;
};
// -> { a, b } (names, or null = the window in front / pick it yourself) | null
function sideBySide(text) {
  const t = String(text || '').trim().replace(POLITE_RE, '').replace(TAIL_RE, '').replace(/[.!?]+$/, '');
  let m;
  if (/^(?:side by side|split (?:the )?screen|split screen|tile (?:the )?windows|tile (?:them|windows)|put them side by side)$/i.test(t)) return { a: null, b: null };
  if ((m = /^(?:put|place|show|snap|arrange|set|open|bring up|have|line up|get)?\s*(.+?)\s+(?:and|with|plus|next to|beside|alongside)\s+(.+?)\s+(?:side by side|next to each other|next to one another|split screen|beside each other|together side by side)$/i.exec(t))) return { a: cleanName(m[1]), b: cleanName(m[2]) };
  if ((m = /^(?:put|place|show|snap|open|have|bring up)?\s*(?:this|it|the current (?:window|app)|this window)?\s*side by side (?:with|and|next to|beside)\s+(.+)$/i.exec(t))) return { a: null, b: cleanName(m[1]) };
  if ((m = /^(?:snap|put|move|place)\s+(.+?)\s+(?:to the |on the )?left\s*(?:and|,|then)\s*(.+?)\s+(?:to the |on the )?right$/i.exec(t))) return { a: cleanName(m[1]), b: cleanName(m[2]) };
  if ((m = /^(?:split|snap|tile)\s+(.+?)\s+(?:and|with|plus)\s+(.+)$/i.exec(t))) return { a: cleanName(m[1]), b: cleanName(m[2]) };
  return null;
}

// ---------------------------------------------------------------------------------------- close
// "close this window", "close it" -> the window in front (target null). "close brave" -> 'brave'. Not tabs: those have
// their own quick command (Ctrl+W). -> { target } | null
function closeTarget(text) {
  const t = String(text || '').trim().replace(POLITE_RE, '').replace(TAIL_RE, '').replace(/[.!?]+$/, '');
  const m = /^(?:close|quit|exit|kill|shut down|shut|end)\s+(.+)$/i.exec(t);
  if (!m) return /^(?:close|quit|exit)$/i.test(t) ? { target: null } : null;
  let n = m[1].trim();
  if (/^(?:tab|tabs|this tab|the tab|current tab|other tabs|all tabs|document|the document|this document|doc|file|the file|this file|page|this page|the page|dialog|the dialog|popup|the popup|menu|the menu)$/i.test(n)) return null;
  if (/^(?:this|that|it|the window|window|this window|that window|the current window|current window|this app|the app|app|this application|current app|this program|the program)$/i.test(n)) return { target: null };
  n = n.replace(/^(?:the|my)\s+/i, '').replace(/\s+(?:window|app|application|program|browser)$/i, '').trim();
  return n && n.split(/\s+/).length <= 4 ? { target: n } : null;
}

// ---------------------------------------------------------------------------------------- bring to the front (DASH-FRONT)
// "bring chrome to the front", "bring Word up", "bring up the chrome window", "where is my Chrome window",
// "show me Excel", "open FacultyMind": focus a window that is ALREADY open, never start a second copy.
// "bring up chrome" / "switch to chrome" stay the open_app rule, which also focuses an open window and
// launches the app only when it is not running. "show me" / "where is" count only for an app name that is
// known, or one that ends in "window" / "app", so "where is the search bar" stays a guide ask.
// -> { target } ('FacultyMind' for the app itself) | null
const FACULTYMIND = /^faculty\s?(?:mind|mine|minds)$/i;
const KNOWN_WINDOWS = /^(?:chrome|google chrome|brave|edge|microsoft edge|firefox|opera|word|microsoft word|excel|microsoft excel|powerpoint|outlook|onenote|notepad|file explorer|explorer|teams|vs code|vscode|visual studio code|terminal|powershell|spotify|whatsapp|zoom|calculator|paint|task manager|settings)$/i;
function focusTarget(text) {
  const t = String(text || '').trim().replace(POLITE_RE, '').replace(TAIL_RE, '').replace(/[.!?]+$/, '');
  let m, name = null, windowWord = false;
  if ((m = /^(?:bring|pull|put|get|move|send)\s+(.+?)\s+(?:up\s+)?(?:to|in|into|on)\s+(?:the\s+)?(?:front|foreground|top)(?:\s+of\s+(?:the\s+)?(?:screen|everything|other windows|my windows|the other windows))?$/i.exec(t))) name = m[1];
  else if ((m = /^(?:bring|pull)\s+(?:up\s+|forward\s+)(?:the\s+|my\s+)?(.+?)\s+(?:window|app|application)$/i.exec(t))) { name = m[1]; windowWord = true; }
  else if ((m = /^(?:bring|pull)\s+(.+?)\s+(?:up|forward|front)$/i.exec(t))) name = m[1];
  else if ((m = /^(?:open|bring up|show|show me|switch to|go to|launch|pull up)\s+(?:the\s+|my\s+)?(faculty\s?(?:mind|mine|minds))(?:\s+(?:app|application|window))?$/i.exec(t))) return { target: 'FacultyMind' };
  else if ((m = /^(?:show me|where(?:'s| is| are)|find|locate)\s+(?:the\s+|my\s+)?(.+?)$/i.exec(t))) {
    let n = m[1].trim();
    if (/\s(?:window|app|application)$/i.test(n)) windowWord = true;
    n = n.replace(/\s+(?:window|app|application)$/i, '').trim();
    if (!(windowWord || KNOWN_WINDOWS.test(n) || FACULTYMIND.test(n))) return null;
    name = n;
  }
  if (!name) return null;
  name = String(name).replace(/^(?:the|my)\s+/i, '').replace(/\s+(?:window|app|application|program)$/i, '').trim();
  if (!name || GENERIC.test(name) || /^(?:it|this|that|them|everything|up|front|forward)$/i.test(name) || name.split(/\s+/).length > 4) return null;
  return { target: FACULTYMIND.test(name) ? 'FacultyMind' : name };
}

// ---------------------------------------------------------------------------------------- what a speech engine writes instead
// Each is a way these particular commands come out wrong; none of them is a sentence a person would plausibly say.
const HOMOPHONES = [
  [/^(\s*(?:please\s+)?(?:open|go to|search|search in|on)\s+)(?:you too|you to|youtoo|u tube|you two|you tube)\b/i, '$1YouTube'],
  [/\b(new|close|next|previous|last|switch|reopen)\s+(?:tap|taps|tabbed)\b/gi, (m, v) => v + ' tab'],
  // live 2026-12-26: "new tab" came out as "New Dab" / "New Deb" four times. The whole order only ("open the new Dub" may be a name).
  [/^(\W*(?:please\s+)?(?:open\s+)?(?:a\s+)?(?:new|close(?:\s+(?:the|this))?|next|previous))\s+(?:dab|dabs|deb|debs|dub|tub|tad|depp|tabb)(?=\W*$)/i, '$1 tab'],
  [/^\W*(?:please\s+)?(?:and|an|in|the|tech|tick|day|date|teak|took)\s+(?:a\s+|the\s+|and\s+)*screen\s?shots?(?=\W*$)/i, 'take a screenshot'],
  // "open Word file" is Word, not whichever .docx the Documents folder lists.
  [/^(\W*(?:please\s+)?(?:open|launch|start)\s+)(?:a\s+|the\s+|my\s+)?(?:ms\s+|microsoft\s+)?(word|excel|power\s?point)\s+(?:file|doc|document|sheet|app)(?=\W*$)/i, '$1$2'],
  [/^(\s*(?:please\s+)?)(?:snack|snab|snapped|snaps|snip)\s+(?=(?:this|that|it|the|window)?\s*(?:left|right)\b)/i, '$1snap '],
  [/^(\s*(?:please\s+)?)(?:opn|opne|opin|oh pen|oping)\s+/i, '$1open '],
  [/^(\s*(?:please\s+)?)(?:swish|switched|switching|swich)\s+(?=(?:tab|tabs|window|windows|app|apps|to)\b)/i, '$1switch '],
  [/^(\s*(?:please\s+)?)(?:scrawl|scroll's|scrolls|scrol)\s+(?=(?:down|up|to|a)\b)/i, '$1scroll '],
  [/\btask manger\b|\btask manage\b|\btask manner\b/gi, 'task manager'],
  [/\bfile explore\b|\bfiles explorer\b|\bfile exploded\b/gi, 'file explorer'],
  [/^(\s*(?:please\s+)?)(?:slide|inside)\s+by\s+(?:inside|slide)\b/i, '$1side by side'],
  [/\bside by sight\b|\bside-by-side\b|\bsigh by side\b|\bsite by side\b/gi, 'side by side'],
  [/^(\s*(?:please\s+)?)(?:shows|chose|show's)\s+desktop\b/i, '$1show desktop'],
  [/\bclip board\b/gi, 'clipboard'],
  [/\bbook mark\b/gi, 'bookmark'],
  [/\bdev tool\b/gi, 'dev tools'],
  [/\bre ?fresh\b/gi, 'refresh'],
  [/^(\s*(?:please\s+)?)(?:use|used)\s+(?:the\s+)?(?:key board|keyboards?|key bored)\b/i, '$1use keyboard'],
];
// The command verbs a first word may be a near-miss of ("swich", "scrol", "opne"). Only ones that are not also
// everyday words, and only for a short sentence that starts with a word that is not itself a verb.
const FUZZY_VERBS = ['open', 'close', 'minimize', 'maximize', 'switch', 'scroll', 'refresh', 'select', 'screenshot'];
const KNOWN_FIRST = new Set([...FUZZY_VERBS, 'minimise', 'maximise', 'the', 'this', 'that', 'what', 'when', 'where', 'which', 'with', 'would', 'could', 'should', 'there', 'their', 'these', 'those', 'tell', 'type', 'write', 'search', 'start', 'stop', 'press', 'click', 'copy', 'paste', 'save', 'find', 'show', 'snap', 'move', 'bring', 'pull', 'take', 'turn', 'play', 'pause', 'mute', 'lock']);
// Edit distance with a swap of two neighbours counting as one edit (tiny strings only).
function editDistance(a, b) {
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => { const r = new Array(n + 1).fill(0); r[0] = i; return r; });
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[m][n];
}
function fixCommonHeard(text) {
  let t = String(text || '');
  for (const [re, to] of HOMOPHONES) t = t.replace(re, to);
  const m = /^(\s*(?:please\s+|hey\s+dash[,\s]+)?)([a-z]{5,12})(\b[\s\S]*)$/i.exec(t);
  if (m && t.trim().split(/\s+/).length <= 5) {
    const w = m[2].toLowerCase();
    if (!KNOWN_FIRST.has(w)) {
      // One slip inside the word ("swich", "scrol", "clsoe"), never a longer or shorter form of the verb itself
      // ("closer", "opened", "scrolls" are different words), and never a word that merely sounds like one.
      const hits = FUZZY_VERBS.filter((v) => v.length >= 5 && !w.startsWith(v) && !v.startsWith(w) && editDistance(w, v) <= 1);
      if (hits.length === 1) t = m[1] + hits[0] + m[3];
    }
  }
  return t;
}

// What the "no no" suggestions may offer: every command phrase, and the command words themselves.
const allPhrases = () => Array.from(KEY_MAP.keys());
const COMMAND_VERBS = ['open', 'close', 'minimize', 'maximize', 'switch', 'snap', 'scroll', 'refresh', 'reload', 'zoom', 'select', 'copy', 'paste', 'save', 'lock', 'restore', 'search', 'type', 'undo', 'redo', 'show', 'hide', 'launch', 'press'];

module.exports = { allPhrases, COMMAND_VERBS, VK, KEYS, commonKey, spokenKeys, keysFor, parseKeyWords, refusedChord, sideBySide, closeTarget, focusTarget, fixCommonHeard, norm, labelOf };
