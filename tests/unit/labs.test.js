'use strict';
// Labs flag (CLAUDE.md: Email, Vault, Cortex, portals are Labs, hidden in the competition build) and the
// fresh-install AI default (Shad 2026-11-25: "Claude (my login)").

const h = require('../helpers/harness');
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');

describe('Labs flag', () => {
  before(async () => { delete process.env.FM_LABS; await h.bootMain(); });

  test('off by default; Settings toggle turns it on and off', async () => {
    assert.deepEqual(await h.invoke('labs:get'), { enabled: false, forced: false });
    assert.equal((await h.invoke('labs:set', true)).enabled, true);
    assert.equal((await h.invoke('labs:get')).enabled, true);
    assert.equal((await h.invoke('labs:set', false)).enabled, false);
  });

  test('FM_LABS=1 forces it on', async () => {
    process.env.FM_LABS = '1';
    try { assert.deepEqual(await h.invoke('labs:get'), { enabled: true, forced: true }); }
    finally { delete process.env.FM_LABS; }
  });
});

describe('fresh install', () => {
  test('default AI provider is Claude (my login), not the API-key provider', () => {
    const { db } = h.freshDb();
    assert.equal(db.prepare("SELECT value FROM settings WHERE key='model_active'").get().value, 'claude-login');
  });
});
