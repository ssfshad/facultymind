'use strict';
// DASH-TOOLS (2026-12-25): one action that hands a request to FacultyMind itself.
//
// FacultyMind has its own command router (src/main/dash2-app-router.js): reminders, the schedule, the
// Local Vault, email, Bloom's, ShadSync, the portals. A spoken or typed ask reaches it before DASH's own
// routing. What was missing is the middle of a longer task: "find the syllabus in Downloads and remind me
// at four to send it to the dean" belongs to the agent, and the reminder half belongs to FacultyMind.
//
// The action passes plain words through the same seam (hooks.routeToApp) and gets back ONE bit: whether
// FacultyMind took the request. FacultyMind shows and speaks its own reply. Nothing it knows comes back
// into the model's context, so student names and marks cannot leak through this action whatever is asked.
//
// Pure: the route function is injected. An approval is FacultyMind's own business (its Send card, its
// Delete confirm): this action adds none and removes none.
const MAX_ASK = 300;

function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// route: async (text, { source }) => boolean   (true = FacultyMind took it and is showing its reply)
function createAppBridge({ route, log = () => {} } = {}) {
  const actions = {
    async app(args) {
      const ask = clip(args && (args.ask || args.request || args.text), MAX_ASK);
      if (!ask) return { ok: false, report: 'nothing to hand to FacultyMind: put the request in "ask", in plain words', noLook: true };
      if (typeof route !== 'function') return { ok: false, report: 'FacultyMind is not reachable from here', noLook: true };
      let took = false;
      try { took = (await route(ask, { source: 'typed', fromAgent: true })) === true; }
      catch (e) { log('[hands] app: ' + e.message); return { ok: false, report: 'FacultyMind could not take that just now (' + clip(e.message, 60) + ')', noLook: true }; }
      if (!took) return { ok: false, report: 'FacultyMind did not recognise "' + clip(ask, 80) + '" as one of its own requests; say it more plainly (a reminder, a class, a vault note, an email, a course code), or do it another way', noLook: true };
      return { ok: true, report: 'FacultyMind took "' + clip(ask, 80) + '" and is showing its own reply to the user; what it found stays there', noLook: true };
    },
  };
  return { actions, plan: async () => null, preview: () => null, stepLine: (name) => (name === 'app' ? 'Asking FacultyMind' : null), names: Object.keys(actions) };
}

module.exports = { createAppBridge, MAX_ASK };
