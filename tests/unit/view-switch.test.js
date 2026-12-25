'use strict';
// SWEEP-VIEW-SWITCH (live 2026-12-25): showView (app.js) finished a switch only in the views'
// animationend. With the window covered or minimised Chromium pauses CSS animations, so the event
// never came: four DASH navigations in a row left the old view on screen next to the new one, and the
// UI crawl found Settings "not shown" for the same reason. Runs the real showView against a small
// fake DOM and a fake clock in which animationend fires only when a test fires it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'js', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const m = APP.match(/let _viewTransitioning = false;[\s\S]*?\nfunction showView\(name\) \{[\s\S]*?\n\}\n/);
assert.ok(m, 'showView not found in app.js');
const SRC = m[0];

function makeEl(id, hidden) {
  const cls = new Set(hidden ? ['hidden'] : []);
  const listeners = {};
  return {
    id, dataset: {},
    classList: {
      add: (...c) => c.forEach((x) => cls.add(x)),
      remove: (...c) => c.forEach((x) => cls.delete(x)),
      contains: (c) => cls.has(c),
      toggle: (c, on) => { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); },
    },
    classes: () => [...cls],
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    removeEventListener(t, fn) { listeners[t] = (listeners[t] || []).filter((f) => f !== fn); },
    fire(t, target) { for (const fn of (listeners[t] || []).slice()) fn({ type: t, target: target || this }); },
    listenerCount: (t) => (listeners[t] || []).length,
    querySelectorAll: () => [],
  };
}

function fakeClock() {
  let now = 0, seq = 0;
  const timers = new Map();
  return {
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + (ms || 0), fn }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
    },
  };
}

function setup(names = ['chat', 'schedule', 'settings', 'vault']) {
  const views = names.map((n, i) => makeEl('view-' + n, i !== 0));
  const navs = names.map((n) => { const e = makeEl('nav-' + n, false); e.dataset.view = n; return e; });
  const byId = Object.fromEntries(views.map((v) => [v.id, v]));
  for (const id of ['fc-root', 'fc-panel', 'fc-bubble']) byId[id] = makeEl(id, id !== 'fc-bubble');
  const clock = fakeClock();
  const logs = [];
  const ctx = {
    document: {
      getElementById: (id) => byId[id] || null,
      querySelector: (sel) => {
        assert.equal(sel, '.view:not(.hidden)');
        return views.find((v) => !v.classList.contains('hidden')) || null;
      },
      querySelectorAll: (sel) => {
        if (sel === '.view') return views;
        if (sel === '.nav-item') return navs;
        throw new Error('unexpected selector ' + sel);
      },
    },
    window: { api: { cortex: { log: (...a) => logs.push(a) } } },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
  };
  vm.createContext(ctx);
  vm.runInContext(SRC + '\nglobalThis.__state = () => ({ transitioning: _viewTransitioning });', ctx);
  return {
    show: (n) => ctx.showView(n), clock, logs, byId,
    shown: () => views.filter((v) => !v.classList.contains('hidden')).map((v) => v.id.slice(5)),
    active: () => navs.filter((n) => n.classList.contains('active')).map((n) => n.dataset.view),
    animating: () => views.filter((v) => v.classList.contains('page-enter') || v.classList.contains('page-exit')).map((v) => v.id),
    transitioning: () => ctx.__state().transitioning,
  };
}

test('a switch completes within 250 ms when animationend never fires (covered window, reduced motion)', () => {
  const s = setup();
  s.show('schedule');
  s.clock.tick(250);
  assert.deepEqual(s.shown(), ['schedule']);
  assert.deepEqual(s.active(), ['schedule']);
  assert.deepEqual(s.animating(), []);
  assert.equal(s.transitioning(), false);
});

test('four switches in a row without animation events leave exactly one view, the last one', () => {
  const s = setup();
  for (const n of ['schedule', 'settings', 'vault', 'settings']) {
    s.show(n);
    s.clock.tick(250);
    assert.deepEqual(s.shown(), [n], 'after opening ' + n);
    assert.deepEqual(s.active(), [n]);
    assert.equal(s.transitioning(), false);
  }
  // Rapid calls, as DASH sends them: each one first finishes the switch still running
  const r = setup();
  r.show('schedule'); r.clock.tick(5);
  r.show('settings'); r.clock.tick(30);
  r.show('vault'); r.show('schedule');
  r.clock.tick(250);
  assert.deepEqual(r.shown(), ['schedule']);
  assert.deepEqual(r.active(), ['schedule']);
  assert.deepEqual(r.animating(), []);
  assert.equal(r.transitioning(), false);
});

test('when the animation runs, its end finishes the switch once and the timer adds nothing', () => {
  const s = setup();
  s.show('schedule');
  const old = s.byId['view-chat'], next = s.byId['view-schedule'];
  assert.ok(old.classList.contains('page-exit'));
  old.fire('animationend');
  assert.ok(old.classList.contains('hidden'));
  s.clock.tick(20);
  assert.ok(next.classList.contains('page-enter'));
  assert.equal(s.transitioning(), true);
  next.fire('animationend', { id: 'a card inside the view' });   // a child's animation bubbling up
  assert.equal(s.transitioning(), true, 'a card\'s animation does not end the switch');
  next.fire('animationend');
  assert.equal(s.transitioning(), false);
  assert.deepEqual(s.shown(), ['schedule']);
  assert.deepEqual(s.animating(), []);
  assert.equal(next.listenerCount('animationend'), 0);
  assert.equal(old.listenerCount('animationend'), 0);
  s.clock.tick(500);
  assert.deepEqual(s.shown(), ['schedule']);
  assert.equal(s.logs.length, 1, 'one switch, one activity log line');
});

test('opening the view already on screen changes nothing', () => {
  const s = setup();
  s.show('chat');
  s.clock.tick(250);
  assert.deepEqual(s.shown(), ['chat']);
  assert.equal(s.transitioning(), false);
  assert.equal(s.logs.length, 0);
});
