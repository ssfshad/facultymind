'use strict';
// DASH-ASK and DASH-BLIND, the rules: which questions go to the agent because only an action can answer
// them, which asks start with a look at the screen, and the gate that lets a plain answer hand the ask over.
const test = require('node:test');
const assert = require('node:assert/strict');
const { toolAsk, looksFirst, needGate, isNeed, NEED_LINE } = require('../companion/src/hands/route');

test('toolAsk: a question that needs the web, the person\'s files or the PC goes to the agent', () => {
  const yes = [
    'what is the weather in Dhaka today', "what's the forecast for tomorrow", 'will it rain this afternoon',
    'what is the latest version of Node', 'what is the exchange rate today', 'price of gold today', 'dollar to taka',
    'who won the match yesterday', 'what are the headlines', 'when does the admission for spring 2027 start',
    'search the web for the BAETE manual', 'look up the DIU academic calendar', 'google the population of Sylhet', 'check online whether the portal is down',
    'what is in my downloads folder', 'how many pdfs are in my documents', 'which files are on my desktop', 'list the files in my Downloads',
    'summarize report.pdf', 'what does lab3.docx say', 'tell me about budget 2026.xlsx', 'read out notes.txt',
    'how much battery do I have', 'is my laptop charging', 'how much disk space is left', 'what is my ip address', 'which wifi am I on', 'how much RAM is in use', 'what apps are running',
    'Hey DASH, can you tell me how much free space I have',
  ];
  for (const t of yes) assert.equal(toolAsk(t), true, t);
});

test('toolAsk: what a model can answer in words, and anything about the screen, stays where it was', () => {
  const no = [
    'what is a pivot table', 'explain photosynthesis', 'what is the capital of France', 'hello', 'thanks', '',
    'how do I insert a table in Word', 'where is the save button', 'show me how to share my screen',
    'what does this page say', 'summarize this', 'what is this error', 'read this email to me', 'what is on my screen',
    'open chrome', 'close the window', 'remind me at 4 to call the dean',
    'report.pdf',                                            // a file name alone is not a question about it
    'x'.repeat(500),
  ];
  for (const t of no) assert.equal(toolAsk(t), false, t);
});

test('looksFirst: an ask about what is on the screen now starts with a screenshot', () => {
  const yes = ['click the save button', 'close this tab', 'scroll down', 'play the first video', 'type hello', 'press enter', 'select all the text here',
    'what does this page say', 'copy the link', 'save this file as report', 'tick the checkbox', 'pick the second result', 'go back', 'maximize the window', 'pause', 'undo', ''];
  for (const t of yes) assert.equal(looksFirst(t), true, t);
});

test('looksFirst: files, the web, the PC and opening things start without one', () => {
  const no = ['open notepad and type hello', 'what is in my downloads folder', 'create a file called notes.txt on my desktop', 'set the volume to 30', 'turn on dark mode',
    'search youtube for lofi beats', 'find the latest BAETE manual', 'download the syllabus from the DIU website', 'what is the weather in Dhaka', 'move report.pdf to Documents',
    'make a word document with my lesson plan', 'how much battery do I have', 'open gmail', 'email the dean that I will be late', 'take a screenshot', 'lock my pc'];
  for (const t of no) assert.equal(looksFirst(t), false, t);
});

// What a live run on 2026-12-25 showed.
test('an ask that begins by going somewhere else starts without a look, whatever it mentions later', () => {
  for (const t of ['open the Phone Link app, pick Mum from the contacts and press the call button', 'go to gmail and click the first email', 'search youtube for lofi and play the first result',
    'open settings and tick the dark mode checkbox', 'find the syllabus in downloads and drag it to the desktop', 'make a new folder and select it']) assert.equal(looksFirst(t), false, t);
  // …unless it is about what is on the screen right now.
  for (const t of ['open this file', 'find the word budget on this page', 'what does this button do', 'set this cell to bold']) assert.equal(looksFirst(t), true, t);
  assert.equal(toolAsk('what is the latest stable version of Node.js'), true);
  assert.equal(toolAsk('what is the most recent LTS release of Ubuntu'), true);
});

test('saysCannot: a plain answer that says it cannot do what was asked to be DONE', () => {
  const { saysCannot } = require('../companion/src/hands/route');
  assert.equal(saysCannot('call my mother on her phone', "Shihan, I can't place a phone call from here. I can open apps, files and websites on this PC, though."), true);
  assert.equal(saysCannot('order a pizza', 'I cannot order food for you. You could open the restaurant\'s site.'), true);
  assert.equal(saysCannot('please water the plants', 'I am not able to do anything outside this PC.'), true);
  assert.equal(saysCannot('book a room for Sunday', "I don't have a way to book rooms yet."), true);
  // A question answered with "I can't see…" is not a task DASH failed at.
  assert.equal(saysCannot('what is on my screen', "I can't see your screen from here."), false);
  assert.equal(saysCannot('how do I insert a table', 'I cannot see Word, but the Insert tab has Table.'), false);
  // Only the first sentence counts, and an ordinary answer is an ordinary answer.
  assert.equal(saysCannot('tell my class the quiz moved', 'Sure. Say what the message should read. I can\'t send it without your yes.'), false);
  assert.equal(saysCannot('call my mother', 'Paris.'), false);
  assert.equal(saysCannot('', ''), false);
});

test('needGate: a reply that is the hand-over mark is never released, however it is cut up', () => {
  for (const pieces of [['[NEED]'], ['[', 'NEED', ']'], ['[N', 'EE', 'D]'], ['  [NEED]'], ['[NEED: web]'], ['[ NEED ]'], ['[need]']]) {
    const out = []; const g = needGate((s) => out.push(s));
    for (const p of pieces) g.feed(p);
    assert.equal(g.end(), true, pieces.join('|'));
    assert.deepEqual(out, [], 'nothing was shown or said for ' + pieces.join('|'));
  }
  // Cut off before the bracket closes (a short reply budget): still the mark, still silent.
  const out = []; const g = needGate((s) => out.push(s)); g.feed('[NEE'); assert.equal(g.end(), true); assert.deepEqual(out, []);
});

test('needGate: an ordinary answer passes through whole and in order', () => {
  const run = (pieces) => { const out = []; const g = needGate((s) => out.push(s)); for (const p of pieces) g.feed(p); const need = g.end(); return { need, text: out.join('') }; };
  assert.deepEqual(run(['Paris. ', 'It is the capital of France.']), { need: false, text: 'Paris. It is the capital of France.' });
  assert.deepEqual(run(['[', 'Note] check the date.']), { need: false, text: '[Note] check the date.' });
  assert.deepEqual(run(['[N', 'ot sure] about that.']), { need: false, text: '[Not sure] about that.' });
  assert.deepEqual(run(['N', 'o.']), { need: false, text: 'No.' });
  assert.deepEqual(run(['']), { need: false, text: '' });
  // The first piece is released as soon as it cannot be the mark: nothing waits for the end.
  const out = []; const g = needGate((s) => out.push(s)); g.feed('About 40 minutes.'); assert.deepEqual(out, ['About 40 minutes.']);
});

test('isNeed: the same decision for a reply that came back whole', () => {
  assert.equal(isNeed('[NEED]'), true); assert.equal(isNeed('  [NEED: files] '), true); assert.equal(isNeed('[NEED] web'), true);
  assert.equal(isNeed('I need more detail.'), false); assert.equal(isNeed('Paris.'), false); assert.equal(isNeed(''), false);
  assert.equal(isNeed('[NEED] Actually the answer is forty-two and here is why it matters.'), false, 'a real answer after the mark is an answer');
  assert.match(NEED_LINE, /\[NEED\]/);
});
