'use strict';
// VAULT-DROP (live 2026-12-12): files dragged onto the Vault did nothing. The app-wide smart drop
// overlay (z-index 9999) appeared on dragenter and covered the Vault, so the Vault's own drop
// handler never ran; the smart drop sent only the first file to smart route.
// Runs the real setupGlobalDropZone (app.js) and setupDragDrop (vault.js) against a small fake DOM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'js', f), 'utf8');
const grab = (src, re) => { const m = src.match(re); assert.ok(m, 'function not found: ' + re); return m[0]; };
const GLOBAL_SRC = grab(read('app.js'), /function setupGlobalDropZone\(\) \{[\s\S]*?\r?\n\}\r?\n/);
const VAULT_SRC = grab(read('vault.js'), / {2}function setupDragDrop\(\) \{[\s\S]*?\r?\n {2}\}\r?\n/);

function el(hidden) {
  const cls = new Set(hidden ? ['hidden'] : []);
  return {
    listeners: {},
    classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c) },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
  };
}

function setup({ vaultOpen }) {
  const els = {
    'view-vault': el(!vaultOpen), 'vault-drag-overlay': el(true),
    'global-drop-overlay': el(true), 'dash-global-loading': el(true),
  };
  const win = el(false);
  const calls = { saved: [], routed: [] };
  const ctx = {
    document: { getElementById: id => els[id] || null },
    window: win,
    alert: () => {}, console,
    loadItems: async () => {},
  };
  win.api = {
    vault: { saveFile: async (o) => { calls.saved.push(o.name); return { ok: true }; } },
    ai: { smartRoute: async (_b, _t, name) => { calls.routed.push(name); return { ok: true }; } },
  };
  vm.createContext(ctx);
  vm.runInContext(GLOBAL_SRC + VAULT_SRC + 'setupGlobalDropZone(); setupDragDrop();', ctx);

  // Events bubble from the Vault view up to the window; the global overlay sits above
  // everything when it is shown, so a drop then lands on it and only reaches the window.
  const fire = async (type, files) => {
    const e = { preventDefault() {}, dataTransfer: { types: ['Files'], files } };
    const overlayUp = !els['global-drop-overlay'].classList.contains('hidden');
    const chain = overlayUp || !vaultOpen ? [win] : [els['view-vault'], win];
    for (const node of chain) for (const fn of node.listeners[type] || []) await fn(e);
  };
  return { els, calls, fire };
}

const file = (name) => ({ name, type: 'application/pdf', arrayBuffer: async () => new ArrayBuffer(4) });
const FILES = [file('a.pdf'), file('b.docx'), file('c.png')];

test('VAULT-DROP: files dropped on the open Vault are all saved; the smart drop stays out', async () => {
  const { els, calls, fire } = setup({ vaultOpen: true });
  await fire('dragenter', FILES);
  assert.ok(els['global-drop-overlay'].classList.contains('hidden'), 'smart drop overlay must not cover the Vault');
  assert.ok(!els['vault-drag-overlay'].classList.contains('hidden'), 'the Vault shows its own drop hint');
  await fire('dragover', FILES);
  await fire('drop', FILES);
  assert.deepEqual(calls.saved, ['a.pdf', 'b.docx', 'c.png']);
  assert.deepEqual(calls.routed, []);
  assert.ok(els['vault-drag-overlay'].classList.contains('hidden'));
});

test('VAULT-DROP: on other screens the smart drop still takes the file', async () => {
  const { els, calls, fire } = setup({ vaultOpen: false });
  await fire('dragenter', FILES);
  assert.ok(!els['global-drop-overlay'].classList.contains('hidden'));
  await fire('drop', FILES);
  assert.deepEqual(calls.routed, ['a.pdf']);
  assert.deepEqual(calls.saved, []);
});
