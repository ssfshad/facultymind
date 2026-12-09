'use strict';
// DASH-FRONT: bring a window to the FRONT, and say plainly when it will not come.
//
// Windows' foreground lock stops a background process from taking focus, so a
// window DASH opens often stays behind the others. The recipe itself runs in the
// sidecar (reflex/hands.ps1, DashHands.Activate: restore if minimised,
// AllowSetForegroundWindow, Alt tap, AttachThreadInput to the foreground thread,
// BringWindowToTop + SetForegroundWindow, then a brief HWND_TOPMOST toggle as a
// last resort). This module is the poll around it: after a launch the window may
// not exist yet, so ask the sidecar again every ~250 ms until it is in front or
// the time is up, and report which of the two failures it was.
//
// It only ever runs for something the person just asked for (open, bring up,
// show me). When the launch was slow and the person has since gone to another
// window, `yieldIfMoved` leaves them there instead of pulling the focus back.
//
// Dependencies are injected so the whole sequence runs in tests with fakes.

const FRONT_MS = 3000;
const STEP_MS = 250;

function createFront({ probe, hands, isFront, selfPid = -1, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), log = () => {} }) {
  async function readFg() {
    if (!probe) return null;
    try { const r = await probe.request('fg', { ignorePid: selfPid }, 1500); return r && r.hwnd ? r : null; } catch (_) { return null; }
  }

  // target: { name, titleContains, process, label }. At least a name or a title word, or only a check of the front window.
  // opts: { timeoutMs, waitForWindow (false: one look for an existing window, no waiting), before (the front hwnd at launch), yieldIfMoved }
  // -> { ok, state, fg, title, restored, say }
  //    state: 'already' (it was in front) | 'front' (brought there) | 'not_found' (no such window appeared)
  //           | 'behind' (the window exists, Windows kept it back) | 'user_moved' (left alone) | 'unchecked' (nothing to check with)
  async function bringToFront(target, opts = {}) {
    const t = target || {};
    const label = t.label || t.name || t.titleContains || 'that window';
    const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : FRONT_MS;
    const wait = opts.waitForWindow !== false;
    const canAsk = Boolean(hands && (t.name || t.titleContains));
    const mine = (fg) => (typeof isFront === 'function' ? isFront(fg, t) : false);
    if (!probe && !canAsk) return { ok: false, state: 'unchecked', say: '' };
    const t0 = now();
    let found = false, restored = false, asked = 0, lastAskAt = -1e9, first = true;
    for (;;) {
      const fg = await readFg();
      if (mine(fg)) return { ok: true, state: first ? 'already' : 'front', fg, title: fg.title || '', restored, say: label + ' is in front' + (fg.title ? ' ("' + String(fg.title).slice(0, 50) + '")' : '') };
      first = false;
      const elapsed = now() - t0;
      // Slow launch and the person has gone elsewhere: no tug of war.
      if (opts.yieldIfMoved && fg && opts.before && fg.hwnd !== opts.before && elapsed > 1500 && !(selfPid > 0 && fg.pid === selfPid)) {
        return { ok: false, state: 'user_moved', fg, say: label + ' opened; "' + String(fg.title || fg.process || 'another window').slice(0, 40) + '" is in front now, so I left the focus alone' };
      }
      if (canAsk && now() - lastAskAt >= 450) {
        lastAskAt = now(); asked++;
        try {
          const r = await hands.request('win.activate', { name: t.name || undefined, titleContains: t.titleContains || undefined, selfPid: selfPid > 0 ? selfPid : undefined }, 2800);
          if (r && r.found) found = true;
          if (r && r.restored) restored = true;
          if (r && r.ok) {
            // The sidecar says it is in front; one more look says whether it stayed.
            await sleep(120);
            const g = await readFg();
            if (!probe || !g || mine(g) || g.hwnd === r.hwnd) return { ok: true, state: 'front', fg: g || { hwnd: r.hwnd, title: r.title || '', process: r.process || '' }, title: (g && g.title) || r.title || '', restored, say: label + ' is in front' + (restored ? ' (restored from the taskbar)' : '') };
          }
          // An old helper without the op, or no window yet: keep asking until time is up.
        } catch (e) { log('[front] win.activate failed: ' + (e && e.message)); }
        if (!wait && asked >= 1 && !found) break;
      }
      if (now() - t0 >= timeoutMs) break;
      await sleep(STEP_MS);
    }
    if (!found) return { ok: false, state: 'not_found', say: label + ' has no open window' + (wait ? ' (none appeared in ' + Math.round(timeoutMs / 1000) + ' seconds)' : '') };
    return { ok: false, state: 'behind', say: label + ' is open but Windows kept it behind the other windows; it should be flashing in the taskbar' };
  }

  return { bringToFront, readFg };
}

module.exports = { createFront, FRONT_MS, STEP_MS };
