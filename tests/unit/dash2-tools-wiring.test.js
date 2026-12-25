'use strict';
// DASH-TOOLS / DASH-BLIND / DASH-ASK / DASH-TEACH: the wiring in DASH's main file, which only runs inside
// Electron. The behaviour is tested where it lives (src/dash2/test/agent-blind, route, teach); here the
// source is read to make sure each piece is actually connected, in the order that matters.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
// Line endings differ between checkouts (CRLF on Windows through autocrlf): the checks are written for \n.
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const INDEX = read('src/dash2/companion/index.js');
const AGENT = read('src/dash2/companion/src/hands/agent.js');
const HOME = read('src/dash2/companion/home/home.js');
const between = (src, from, to) => { const a = src.indexOf(from); assert.ok(a >= 0, 'missing: ' + from); const b = src.indexOf(to, a + from.length); assert.ok(b > a, 'missing after it: ' + to); return src.slice(a, b); };

describe('the actions that need no screen are wired into Hands', () => {
  test('buildActions hands the extra modules to the registry, and each one may fail to load without stopping Hands', () => {
    const build = between(INDEX, 'function buildActions()', '\nfunction getAgent()');
    assert.match(build, /extras: buildExtras\(system, \{ execFile, handsApi \}\)/);
    const extras = between(INDEX, 'function buildExtras(', '\n}\n');
    for (const mod of ['./src/hands/docs', './src/hands/web', './src/hands/controls']) assert.ok(extras.includes("require('" + mod + "')"), mod);
    assert.match(extras, /createAppBridge\(/);
    assert.match(extras, /const add = \(name, make\) => \{ try \{[^}]*\} catch \(e\) \{ console\.log\(/, 'a module that throws is logged and left out');
    // Every module gets the same path rules, Recycle Bin and undo journal as the file actions.
    assert.ok((extras.match(/\btools,/g) || []).length >= 3);
  });

  test('a script for PowerShell is the module\'s constant; values travel in the environment', () => {
    assert.match(INDEX, /runExec\(execFile, 'powershell\.exe', \['-NoProfile', '-NonInteractive', '-Command', String\(script\)\], o\)/);
    const exec = between(INDEX, 'function runExec(', '\n}\n');
    assert.match(exec, /env: Object\.assign\(\{\}, process\.env, o\.env \|\| \{\}\)/);
    assert.doesNotMatch(exec, /shell:\s*true/);
  });

  test('a PDF DASH writes is printed by a hidden page with scripts off, which is always destroyed', () => {
    const pdf = between(INDEX, 'async function htmlToPdf(', '\n}\n');
    assert.match(pdf, /javascript: false/); assert.match(pdf, /sandbox: true/);
    assert.match(pdf, /finally \{[^}]*w\.destroy\(\)/);
  });

  test('the agent is given the prompt for the actions it has, the glance, the look rule, taught steps and the clock', () => {
    const agent = between(INDEX, 'agent = new HandsAgent({', '\n  });');
    assert.match(agent, /system: handsSystemFor\(actions\.names\)/);
    assert.match(agent, /glance: async \(\) => \(\{ fg: await getGuide\(\)\.foreground\(\) \}\)/);
    assert.match(agent, /needsLook: \(text\) => \(blindFirst\(\) \? HandsRoute\.looksFirst\(text\) : true\)/);
    assert.match(agent, /howto: \(goal\) =>/); assert.match(agent, /clock: nowInWords/);
    // The spare is warmed with the very prompt the agent sends.
    assert.match(INDEX, /const HANDS = agent && agent\.d && agent\.d\.system \? agent\.d\.system : require\('\.\/src\/hands\/prompt'\)\.SYSTEM/);
  });
});

describe('a question that needs an action reaches the agent', () => {
  test('by rule, before the plain answer; and by the plain answer handing it over', () => {
    const core = between(INDEX, 'function routeAnswerCore(', '\n}\n');
    assert.ok(core.indexOf('HandsRoute.toolAsk(kind.text)') < core.indexOf("'-> plain answer"), 'the rule is asked before the plain answer');
    assert.match(core, /startAgentAsk\(kind\.text, source, heardAt, taughtAsk \? 'taught' : findOut \? 'find out' : ''\)/);
    // An ask the person taught DASH is the agent's as well, so their steps are used instead of a second "I cannot".
    assert.match(core, /taughtAsk = Boolean\(getLearn\(\)\.howtos\.find\(kind\.text\)\)/);
    assert.ok(core.indexOf('taughtAsk = Boolean(') < core.indexOf("'-> plain answer"));
    const plain = between(INDEX, 'async function answerPlain(', '\n}\n');
    assert.match(plain, /HandsRoute\.needGate\(feed\)/);
    assert.match(plain, /if \(gate && \(gate\.end\(\) \|\| HandsRoute\.isNeed\(answer\)\)\) \{ outcome = 'handed'; handOver = true; return; \}/);
    assert.match(plain, /if \(handOver\) \{ try \{ startAgentAsk\(/);
    assert.ok(plain.indexOf('state.busy = false') < plain.indexOf('if (handOver)'), 'the answer path is released before the agent starts');
    // The same prompt warms the spare and answers the ask.
    assert.equal((INDEX.match(/plainAnswerSystem\(\)/g) || []).length >= 3, true);
  });

  // Live 2026-12-25: "call my mother on her phone" was answered with steps for the person to follow themselves.
  test('something asked to be DONE with a verb no rule knows is the agent\'s, before any answer in words', () => {
    const core = between(INDEX, 'function routeAnswerCore(', '\n}\n');
    const at = core.indexOf('HandsRoute.doAsk(kind.text)');
    assert.ok(at > 0 && at < core.indexOf("'-> plain answer") && at < core.indexOf("'-> steps in words"));
    assert.match(core, /if \(handsOn\(\) && !guideFollowUp && !\(source === 'voice' && OPEN_MIC\) && HandsRoute\.doAsk\(kind\.text\)\) \{ startAgentAsk\(kind\.text, source, heardAt, 'asked to do'\); return; \}/);
    // …and an answer in words that says it cannot (plain, or steps in words) carries Teach me and Add to my list.
    const plain = between(INDEX, 'async function answerPlain(', '\n}\n');
    assert.match(plain, /const cannot = \(mayHandOver \|\| \(opts\.system === Features\.STEPS_IN_WORDS_SYSTEM && handsOn\(\)\)\) && learnOn\(\) && HandsRoute\.saysCannot\(text, spoken\);/);
    assert.match(plain, /\{ id: 'teach-me', label: 'Teach me', primary: true \}, \{ id: 'wish-keep', label: 'Add to my list' \}/);
    assert.match(INDEX, /lastCant: lastCannot,/);
  });

  test('the open room mic never starts the agent, whatever the route', () => {
    const start = between(INDEX, 'function startAgentAsk(', '\n}\n');
    assert.ok(start.indexOf("source === 'voice' && OPEN_MIC") < start.indexOf('getAgent().run('));
    assert.ok(start.indexOf("source === 'voice' && OPEN_MIC") < start.indexOf('submitHandsTask('));
  });
});

describe('"I cannot do that yet" leads somewhere', () => {
  test('the bubble\'s two buttons are the ones the host handles', () => {
    const ids = [...AGENT.matchAll(/id: '(teach-me|wish-keep)'/g)].map((m) => m[1]);
    assert.deepEqual(ids.sort(), ['teach-me', 'wish-keep']);
    assert.match(INDEX, /p\.action === 'teach-me' \|\| p\.action === 'wish-keep'/);
    assert.match(INDEX, /if \(p\.action === 'teach-me'\) getTeach\(\)\.start\(how\); else getTeach\(\)\.keep\(how\);/);
  });

  test('the steps are heard before any other routing, never from the open mic, never while a card waits', () => {
    const route = between(INDEX, 'async function routeUtterance(', '\n}\n');
    const teach = route.indexOf('getTeach().intercept(');
    assert.ok(teach > 0);
    assert.ok(teach < route.indexOf('await taughtIntercept('), 'before taught phrases');
    assert.ok(teach < route.indexOf('await routeToFacultyMind('), 'before FacultyMind takes the words as a command');
    const guard = route.slice(route.lastIndexOf('\n', route.lastIndexOf('if (learnOn()', teach)), teach);
    assert.match(guard, /!\(source === 'voice' && OPEN_MIC\)/); assert.match(guard, /agent\.active\(\) \|\| agent\.asking\(\)/);
  });

  test('what was taught and what was kept show in "What DASH learned", each with Forget', () => {
    assert.match(HOME, /learnedGroup\('Tasks you taught me','howto',l\.howtos,/);
    assert.match(HOME, /learnedGroup\('On your list to teach me','wish',l\.wishes,/);
    assert.match(INDEX, /getLearn\(\)\.forget\(String\(kind\), String\(id\)\)/);
  });
});
