'use strict';
// CHAT-ROUTE: typed chat phrases about the PC / browser go to DASH, vault phrases stay in FacultyMind.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { pcAsk } = h.src('modules/ai/pc-ask');
const rules = h.src('modules/ai/intent-rules');
const R = require('../../src/main/dash2-app-router');

const intentOf = (m) => { const r = rules.classifyByRules(m); return r ? r.intent : null; };

describe('CHAT-ROUTE: web asks go to DASH', () => {
  for (const [m, kind] of [
    ['open google.com', 'web'], ['open https://example.com', 'web'], ['open youtube', 'web'], ['search the web for ai news', 'web'],
    ['open chrome', 'web'], ['please open www.diu.edu.bd', 'web'], ['go to github.com', 'web'], ['launch the browser', 'web'],
    ['google best laptops for teachers', 'web'], ['look up bloom taxonomy online', 'web'], ['open Notepad', 'web'],
    ['can you open youtube for me', 'web'], ['search google for cheap flights', 'web'], ['visit https://diu.edu.bd/news', 'web'],
  ]) test(`"${m}" -> DASH (${kind})`, () => assert.equal((pcAsk(m) || {}).kind, kind));

  for (const m of ['open google.com', 'open https://example.com', 'open youtube', 'search the web for ai news', 'open chrome', 'google best laptops'])
    test(`"${m}" is never VAULT_SEARCH`, () => assert.notEqual(intentOf(m), 'VAULT_SEARCH'));
});

describe('CHAT-ROUTE: PC file and folder asks go to DASH', () => {
  for (const m of ['find the file lab3.pdf on my pc', 'open lab3.pdf', 'move report.pdf to Documents', 'create a folder test on desktop',
    'find lab3.pdf on my computer', 'copy report.docx to downloads', 'rename notes.txt to old.txt', 'make a new folder called exams in documents',
    'please open slides.pptx', 'locate thesis.pdf on my laptop', 'open the downloads folder', 'create a folder test'])
    test(`"${m}" -> DASH (pc)`, () => assert.equal((pcAsk(m) || {}).kind, 'pc'));
});

describe('CHAT-ROUTE: vault and FacultyMind phrases stay in FacultyMind', () => {
  for (const m of ['open my vault', 'find budget.xlsx in my vault', 'find lab3.pdf in the vault', 'open lab3.pdf from the vault', 'show my vault files',
    'save lab3.pdf to my vault', 'create a note in the vault', 'create a note about midterms', 'find my midterm notes', 'find the documents about CLO',
    'open the portal', 'open my inbox', 'open gmail inbox', 'open the email from the dean', 'how do I open chrome', 'what is google.com',
    'what is a folder', 'create a new course ICE450', 'move my Sunday class to 11am', 'search my vault for chrome tips', 'hello', 'open ShadSync',
    'find a good example of a rubric', 'remind me to open youtube at 5pm'])
    test(`"${m}" stays FacultyMind`, () => assert.equal(pcAsk(m), null));

  test('a saved vault title keeps "open lab3.pdf" in the vault', () => {
    assert.equal(pcAsk('open lab3.pdf', { vaultHas: () => true }), null);
    assert.equal((pcAsk('open lab3.pdf', { vaultHas: () => false }) || {}).kind, 'pc');
  });
  test('vaultHas sees real vault titles', () => {
    const { db } = h.freshDb();
    db.prepare("INSERT INTO vault_items (type, title) VALUES ('file','lab3.pdf')").run();
    assert.equal(pcAsk('open lab3.pdf', { vaultHas: (x) => R.vaultHas(db, x) }), null);
    assert.equal((pcAsk('open other9.pdf', { vaultHas: (x) => R.vaultHas(db, x) }) || {}).kind, 'pc');
  });
  test('the old chat rules still read vault files', () => {
    assert.equal(intentOf('open budget.xlsx'), 'VAULT_SEARCH');
    assert.equal(intentOf('find my midterm file'), 'VAULT_SEARCH');
    assert.equal(intentOf('show my vault files'), 'VAULT_SEARCH');
    assert.equal(intentOf('find budget.xlsx in my vault'), 'VAULT_SEARCH');
  });
  test('voice router: PC phrases go to DASH, vault ones to FacultyMind', () => {
    const { db } = h.freshDb();
    for (const m of ['open google.com', 'search the web for ai news', 'open lab3.pdf', 'create a folder test on desktop'])
      assert.equal(R.decide(m, { db }).handled, false, m);
    assert.equal(R.decide('open my vault', { db }).handled, true);
    assert.equal(R.decide('find budget.xlsx in my vault', { db }).handled, true);
  });
});
