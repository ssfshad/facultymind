'use strict';
// DASH-W7: idle CPU. Once DASH is asleep and its hover has settled, the knot overlay's
// loop stops (no frame callback, no timer: a static frame) and any activity starts it again.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DIR = path.join(__dirname, '..', '..', 'src', 'dash2', 'companion', 'renderer');

// A fake page: canvas calls do nothing, rAF and setTimeout are queued and run by hand.
function page() {
  let now = 0, rafs = [], timers = [];
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => ({ addColorStop() {} })), set: (o, k, v) => { o[k] = v; return true; } });
  const canvas = () => ({ width: 0, height: 0, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, getContext: () => ctx, getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, width: 160, height: 160 }) });
  const win = {
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, location: { search: '' },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {}, removeEventListener() {},
  };
  const sandbox = {
    window: win, document: { hidden: false }, performance: { now: () => now }, console, Math, Object, Number, Array, String, JSON, Map, Set, Float32Array, Float64Array, Proxy, Symbol,
    requestAnimationFrame: (fn) => { rafs.push(fn); return rafs.length; },
    cancelAnimationFrame: () => { rafs = []; },
    setTimeout: (fn, ms) => { timers.push({ fn, at: now + ms }); return timers.length; },
    clearTimeout: () => { timers = []; },
  };
  win.window = win;
  vm.createContext(sandbox);
  for (const f of ['knot-spec.js', 'knot-engine.js']) vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), sandbox, { filename: f });
  const engine = win.DashKnotEngine.mount({ body: canvas(), thread: canvas() });
  // Advance the clock in display frames, running whatever is due.
  function run(seconds, fps = 60) {
    const end = now + seconds * 1000;
    while (now < end) {
      now += 1000 / fps;
      const due = timers.filter((t) => t.at <= now); timers = timers.filter((t) => t.at > now);
      for (const t of due) t.fn();
      const fns = rafs; rafs = [];
      for (const fn of fns) fn();
    }
  }
  return { engine, run, pending: () => rafs.length + timers.length };
}

describe('knot overlay idle CPU', () => {
  test('asleep: the loop stops, and wakes on activity', () => {
    const { engine, run, pending } = page();
    assert.ok(engine, 'engine mounted');
    const knot = engine.knot;
    run(2);
    assert.equal(knot.stats().loopRunning, true, 'awake at rest the hover still runs');
    knot.sleep();
    run(20);
    const s = knot.stats();
    assert.equal(s.asleep, true);
    assert.equal(s.errors, 0);
    assert.equal(s.loopRunning, false, 'asleep and settled: no frame or timer scheduled');
    assert.equal(pending(), 0);
    const frames = s.frames;
    run(10);
    assert.equal(knot.stats().frames, frames, 'nothing drawn while parked');
    // Any activity wakes it.
    knot.setState('thinking');
    assert.equal(knot.stats().loopRunning, true);
    run(1);
    assert.ok(knot.stats().frames > frames, 'drawing again');
    assert.equal(knot.stats().asleep, false);
  });

  test('wake() from parked sleep starts the loop', () => {
    const { engine, run } = page();
    engine.knot.sleep(); run(20);
    assert.equal(engine.knot.stats().loopRunning, false);
    assert.equal(engine.knot.wake(), true);
    assert.equal(engine.knot.stats().loopRunning, true);
    run(1);
    assert.equal(engine.knot.stats().errors, 0);
  });

  test('a held surface (bubble, tour card) parks when white, draws the glow slowly when coloured', () => {
    const { engine, run } = page();
    const { knot, thread } = engine;
    knot.setState('ready');
    run(2);
    assert.ok(thread.reachTo({ x: 400, y: 300 }), 'surface thread out');
    thread.setHeld(true);
    run(5);
    let s = knot.stats();
    assert.equal(s.frozen, true, 'strand frozen under the surface');
    assert.equal(s.loopRunning, false, 'white and held: parked');
    let f = s.frames;
    run(5);
    assert.equal(knot.stats().frames, f, 'nothing drawn while parked');
    // Thinking: the glow breathes, drawn at about heldGlowFps (10), not 30.
    knot.setState('thinking');
    assert.equal(knot.stats().loopRunning, true, 'a state change wakes it');
    run(2);
    f = knot.stats().frames;
    run(10);
    const perSec = (knot.stats().frames - f) / 10;
    assert.ok(perSec >= 8 && perSec <= 12, 'held glow at ~10 fps, got ' + perSec);
    // Speaking keeps the full rate: the voice level moves the colour.
    knot.setState('speaking');
    run(1);
    f = knot.stats().frames;
    run(2);
    assert.ok((knot.stats().frames - f) / 2 >= 25, 'speaking draws at the normal rate');
    // Back to white: parks again; letting the surface go wakes it.
    knot.setState('ready');
    run(3);
    assert.equal(knot.stats().loopRunning, false);
    thread.setHeld(false);
    assert.equal(knot.stats().loopRunning, true);
    run(1);
    assert.equal(knot.stats().frozen, false);
    assert.equal(knot.stats().errors, 0);
  });

  test('an idle tick from the host does not wake a parked DASH', () => {
    const { engine, run } = page();
    engine.knot.sleep(); run(20);
    engine.knot.setState('idle');
    assert.equal(engine.knot.stats().loopRunning, false);
  });
});
