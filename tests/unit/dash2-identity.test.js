'use strict';
// DASH-IDENTITY (Shad, 2026-12-09): DASH knows who it is and who it talks to. One shared block rides in
// every model prompt; the teacher is Shihan Fardin by default; the name is respelt for the synthesizer only
// and normalised when a speech engine mishears it.
const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SRC = path.join(ROOT, 'src', 'dash2', 'companion', 'src');
const Identity = require(path.join(SRC, 'identity'));
const { withDashIdentity } = require(path.join(SRC, 'llm'));
const { createMemory } = require(path.join(SRC, 'memory'));
const speakable = require(path.join(ROOT, 'src', 'dash2', 'companion', 'renderer', 'speakable'));
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

// Conservative: English prose runs ~4 characters per token; 3.5 leaves margin.
const tokens = (s) => Math.ceil(s.length / 3.5);

describe('identity block', () => {
  test('says who DASH is and what it does, and stays under the token budget', () => {
    const b = Identity.identityBlock();
    for (const w of ['I am DASH', 'inside FacultyMind', 'Shad, DIU', 'Bloom', 'CLO', 'ShadSync', 'BAETE', 'Syllabus Doctor', 'schedule', 'Email', 'Local Vault', 'DIU/BLC', 'open apps, files and websites', 'never leave this laptop']) {
      assert.ok(b.includes(w), 'missing: ' + w);
    }
    assert.ok(tokens(b) <= 180, 'identity block is ~' + tokens(b) + ' tokens');
  });
  test('names the teacher Shihan by default, or the saved first name', () => {
    assert.match(Identity.identityBlock(), /Shihan/);
    assert.match(Identity.identityBlock('Nadia Rahman'), /talk to is Nadia;/);
    assert.doesNotMatch(Identity.identityBlock(), /bSirb|address them as Shadb/);
  });
  test('withIdentity prefixes once and is idempotent', () => {
    const once = Identity.withIdentity('Answer briefly.');
    assert.ok(once.startsWith('I am DASH'));
    assert.ok(once.endsWith('Answer briefly.'));
    assert.equal(Identity.withIdentity(once), once);
  });
  test('the model wrapper adds it to stream and complete, for any provider, except strict-JSON calls', async () => {
    const seen = [];
    const fake = { provider: 'x', ready: true, stream: async (p) => { seen.push(p.system); }, complete: async (p) => { seen.push(p.system); } };
    const l = withDashIdentity(fake);
    await l.complete({ system: 'Hands prompt' });
    await l.stream({ system: 'Guide prompt' });
    await l.complete({ system: 'Classify', json: true });
    assert.ok(seen[0].startsWith('I am DASH') && seen[0].endsWith('Hands prompt'));
    assert.ok(seen[1].startsWith('I am DASH') && seen[1].endsWith('Guide prompt'));
    assert.equal(seen[2], 'Classify');
  });
  test('the prompt builders use it: appGuide, llm.js and FacultyMind\'s chat prompt', () => {
    assert.match(read('src/dash2/companion/index.js'), /Identity\.identityBlock\(firstName\(\)\)/);
    assert.match(read('src/dash2/companion/src/llm.js'), /withIdentity\(p\.system\)/);
    const mr = read('src/modules/ai/model-router.js');
    assert.match(mr, /_identity\.identityBlock\(_teacher\)/);
    assert.doesNotMatch(mr, /built for Professor Shad/);
  });
});

describe('the teacher\'s name', () => {
  const mem = (file) => createMemory({ file, log: () => {} });
  const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-id-')), 'memory.json');

  test('is seeded as Shihan Fardin when none is set, and shows as first name Shihan', () => {
    const m = mem(tmp());
    assert.equal(Identity.seedName(m), true);
    assert.equal(m.profile()['name.full'], 'Shihan Fardin');
    assert.equal(m.profile()['name.first'], 'Shihan');
    assert.match(m.summary(), /Shihan Fardin/);
  });
  test('never overrides a name the person gave, and a forgotten default stays forgotten', () => {
    const m = mem(tmp());
    m.add('name.full', 'Nadia Rahman', 'you');
    assert.equal(Identity.seedName(m), false);
    assert.equal(m.profile()['name.first'], 'Nadia');

    const f = tmp();
    const a = mem(f); Identity.seedName(a);
    a.remove(a.best('name.full').id); a.save();
    const b = mem(f); b.load && b.load();
    assert.equal(Identity.seedName(b), false);
    assert.equal(b.best('name.full'), null);
  });
  test('a name typed later wins over the default', () => {
    const m = mem(tmp());
    Identity.seedName(m);
    m.add('name.full', 'Nadia Rahman', 'you');
    assert.equal(m.best('name.full').value, 'Nadia Rahman');
  });
});

describe('pronunciation is for the synthesizer only', () => {
  test('forSpeech respells the name and is idempotent', () => {
    assert.equal(Identity.forSpeech('Hi, Shihan Fardin.'), 'Hi, Sheehaan Fardeen.');
    assert.equal(Identity.forSpeech(Identity.forSpeech('Shihan')), 'Sheehaan');
    assert.equal(Identity.forSpeech('Shihanabad'), 'Shihanabad');
  });
  test('the speech text (speakable) is respelt; the on-screen reply string is not touched', () => {
    const reply = 'Good morning, Shihan Fardin. You have a class at 10.';
    assert.match(speakable.speakable(reply), /Sheehaan Fardeen/);
    assert.equal(reply, 'Good morning, Shihan Fardin. You have a class at 10.');
  });
  test('wired only on the TTS path: Kokoro synth() and the speech text; never the reply or the prompt', () => {
    assert.match(read('src/dash2/companion/src/voice/index.js'), /forSpeech\(text\)/);
    assert.doesNotMatch(read('src/dash2/companion/index.js'), /forSpeech/);
    assert.doesNotMatch(read('src/dash2/companion/src/llm.js'), /forSpeech/);
    assert.doesNotMatch(read('src/dash2/companion/renderer/renderer.js'), /Sheehaan/);
  });
});

describe('speech-to-text variants normalise to the name', () => {
  test('each way the engine writes it becomes Shihan Fardin', () => {
    for (const heard of ['Sheehan Fardeen', 'Shihan Fardin', 'Shehan Fardin', 'Sheehaan Fardeen', 'shihan fardin', 'Shee han Fardine']) {
      assert.equal(Identity.fixHeardName(heard), 'Shihan Fardin', heard);
    }
    assert.equal(Identity.fixHeardName('hello sheehan, what is on today'), 'hello Shihan, what is on today');
    assert.equal(Identity.fixHeardName('open notepad'), 'open notepad');
  });
  test('the voice router applies it (fixHeard)', () => {
    const { fixHeard } = require(path.join(SRC, 'reflex', 'rules'));
    assert.equal(fixHeard('my name is Sheehan Fardeen'), 'my name is Shihan Fardin');
  });
});
