'use strict';
// Everything DASH learns about this person, in one place: how their voice comes out (heard-fixes), the names and
// habits (names, habits), the tasks they repeat (macros). One folder on this PC, never sent anywhere. Reads are
// in-memory; writes are batched; the scan and the daily tidy run in the background, not on a request.
const nodePath = require('path');
const { createStore } = require('./store');
const { createHeardFixes } = require('./heard-fixes');
const { createNames } = require('./names');
const { createMacros } = require('./macros');
const { createHabits } = require('./habits');
const { createHowtos } = require('./howtos');

function createLearning({ dir, homedir, similarity, sensitive = () => false, now = () => Date.now(), log = () => {}, extraRoots = [] } = {}) {
  const store = (name) => createStore({ file: nodePath.join(dir, name + '.json'), fallback: () => ({}), log });
  const stores = { heard: store('heard'), names: store('names'), macros: store('macros'), habits: store('habits'), howtos: store('howtos') };
  const heard = createHeardFixes({ store: stores.heard, now, similarity, sensitive });
  const names = createNames({ store: stores.names, homedir, now, similarity, log, extraRoots });
  const macros = createMacros({ store: stores.macros, now, sensitive });
  const habits = createHabits({ store: stores.habits, now });
  // DASH-TEACH: tasks the person explained to DASH, and asks kept to be taught later.
  const howtos = createHowtos({ store: stores.howtos, now, sensitive });

  const ago = (t) => (t ? Math.max(0, Math.round((now() - t) / 86400000)) : null);

  // What the "What DASH learned" page shows: every kind, in plain rows with an id to forget it by.
  function view() {
    return {
      heard: heard.list().sort((a, b) => (b.hits || 0) - (a.hits || 0)).map((p) => ({ id: p.k, say: p.heard, means: p.meant, uses: p.hits || 0 })),
      aliases: heard.aliases().map((a) => ({ id: a.k, say: a.say, means: a.means })),
      macros: macros.list().sort((a, b) => (b.uses || 0) - (a.uses || 0)).map((m) => ({ id: m.k, goal: m.goal, steps: m.steps.length, uses: m.uses || 0, shortcut: Boolean(m.promoted) })),
      howtos: howtos.list().sort((a, b) => (b.at || 0) - (a.at || 0)).map((h) => ({ id: h.k, goal: h.goal, steps: h.steps, uses: h.uses || 0 })),
      wishes: howtos.wishes().sort((a, b) => (b.at || 0) - (a.at || 0)).map((w) => ({ id: w.text, text: w.text })),
      apps: names.top('app', 8), folders: names.top('folder', 8), files: names.top('file', 6), sites: names.top('site', 8),
      usual: habits.summary(),
      indexed: names.size(),
    };
  }
  function forget(kind, id) {
    switch (kind) {
      case 'heard': return heard.forget(id);
      case 'alias': return heard.forgetAlias(id);
      case 'macro': return macros.forget(id);
      case 'howto': return howtos.forget(id);
      case 'wish': return howtos.forgetWish(id);
      case 'app': case 'folder': case 'file': case 'site': return names.forget(kind, id);
      default: return false;
    }
  }
  function clear(kind) {
    switch (kind) {
      case 'heard': return heard.clear();
      case 'macro': return macros.clear();
      case 'names': return names.clear();
      case 'habits': return habits.clear();
      case 'howtos': return howtos.clear();
      case 'wishes': return howtos.clearWishes();
      case 'all': return heard.clear() + macros.clear() + names.clear() + habits.clear() + howtos.clear() + howtos.clearWishes();
      default: return 0;
    }
  }
  // A readable copy of everything, for the person to keep or inspect.
  function exportAll() { return { exportedAt: new Date(now()).toISOString(), heard: stores.heard.get(), names: stores.names.get(), macros: stores.macros.get(), habits: stores.habits.get(), howtos: stores.howtos.get() }; }
  // Off the hot path: stale items fade, then everything is written.
  function tidy() { try { heard.decay(); } catch (_) { /* ok */ } flush(); }
  function flush() { for (const s of Object.values(stores)) s.flush(); }

  return { heard, names, macros, habits, howtos, view, forget, clear, exportAll, tidy, flush, ago };
}

module.exports = { createLearning };
