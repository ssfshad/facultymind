'use strict';
// The approval rules: which Hands steps ask first, and which never do. Written from the cases that mattered.
const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../companion/src/hands/consent');

const explorer = { process: 'explorer', windowTitle: 'Downloads' };
const term = { process: 'WindowsTerminal', windowTitle: 'PowerShell' };
const ask = (action, ctx, firm) => { const r = c.preview(action, ctx || {}); assert.ok(r, JSON.stringify(action) + ' should ask'); if (firm !== undefined) assert.equal(r.firm, firm, JSON.stringify(action)); };
const free = (action, ctx) => assert.equal(c.preview(action, ctx || {}), null, JSON.stringify(action) + ' should not ask');

test('safe steps never ask', () => {
  free({ name: 'open_app', args: { name: 'File Explorer' } });
  free({ name: 'click', args: { text: 'Open' } }, { targetName: 'Open' });
  free({ name: 'click', args: { text: 'Search' } }, { targetName: 'Search' });
  free({ name: 'click', args: { text: 'Documents' } }, { targetName: 'Documents' });
  free({ name: 'scroll', args: {} });
  free({ name: 'press', args: { keys: 'ctrl+v' } }, { process: 'notepad' });                 // paste in a text editor
  free({ name: 'type', args: { text: 'hello' } }, { process: 'notepad' });
  free({ name: 'drag', args: {} }, { process: 'chrome', toName: 'volume' });                   // a slider
  free({ name: 'press', args: { keys: 'enter' } }, { process: 'chrome', windowTitle: 'Google' });
});

test('delete, move, rename, install, power and permission buttons ask', () => {
  for (const label of ['Delete', 'Move to', 'Rename', 'Replace the files in the destination', 'Install', 'Shut down', 'Restart', 'Allow', 'Run as administrator', 'Open and delete']) {
    ask({ name: 'click', args: { text: label } }, { targetName: label }, false);
  }
  ask({ name: 'click', args: { text: 'Buy now' } }, { targetName: 'Buy now' }, true);        // money: the button, never a spoken yes
});

test('keys and drags that move or remove files ask, but only where they do that', () => {
  ask({ name: 'press', args: { keys: 'ctrl+x' } }, explorer, false);
  ask({ name: 'press', args: { keys: 'ctrl+v' } }, explorer, false);
  ask({ name: 'press', args: { keys: 'shift+delete' } }, { process: 'notepad' });
  ask({ name: 'press', args: { keys: 'delete' } });
  ask({ name: 'drag', args: { to_text: 'Pictures' } }, Object.assign({ toName: 'Pictures' }, explorer), false);
  ask({ name: 'drag', args: { to_text: 'Recycle Bin' } }, { process: 'chrome', toName: 'Recycle Bin' });
});

test('commands typed into a terminal, and programs, need the button', () => {
  ask({ name: 'type', args: { text: 'rm -rf x', submit: true } }, term, true);
  ask({ name: 'press', args: { keys: 'enter' } }, term, true);
  ask({ name: 'open_app', args: { name: 'setup.exe' } }, {}, true);
  ask({ name: 'open_file', args: {} }, { fileName: 'installer.msi' }, true);
});
