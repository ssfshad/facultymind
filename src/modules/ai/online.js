'use strict';
/**
 * online.js (DASH-OFFLINE-FAST, 2026-12-25) — is the internet reachable, found out quickly.
 *
 * With no network a DASH ask waited about 45 s for the Claude command-line tool to give up before the
 * local model answered. The host asks this first:
 *   - isOnline(): the operating system's own flag (Electron's net.isOnline). "Offline" answers at once.
 *   - probe(timeoutMs): a real reachability test (tcpProbe: a TCP connect, nothing sent) with a hard
 *     timeout; it decides when the flag says online, since a flag of true is inconclusive.
 *   - Probe results are kept okTtlMs (30 s) when reachable and failTtlMs (8 s) when not, so a run of asks
 *     does not probe every time and being offline is never remembered longer than 8 s. One probe at a time.
 * Pure Node, everything injected, never throws.
 */

const net = require('net');

// A TCP connect to host:port, closed as soon as it opens. Through the HTTPS proxy when one is set in the
// environment: that is the road the Claude command-line tool takes, so the proxy is what must answer.
function tcpProbe({ host, port = 443, env = process.env } = {}) {
  let target = { host, port };
  const proxy = env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy || '';
  if (proxy) { try { const u = new URL(proxy); target = { host: u.hostname, port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80) }; } catch (_) { /* unreadable: probe the host itself */ } }
  return (timeoutMs) => new Promise((resolve) => {
    if (!target.host) { resolve(false); return; }
    let done = false, sock = null, timer = null;
    const finish = (ok) => { if (done) return; done = true; clearTimeout(timer); try { sock.destroy(); } catch (_) { /* closed */ } resolve(ok); };
    timer = setTimeout(() => finish(false), timeoutMs);
    try { sock = net.connect({ host: target.host, port: target.port }); } catch (_) { finish(false); return; }
    sock.once('connect', () => finish(true));
    sock.once('error', () => finish(false));
  });
}

function createOnlineCheck({ isOnline, probe, now = Date.now, okTtlMs = 30000, failTtlMs = 8000, timeoutMs = 2500 } = {}) {
  let last = null;      // { ok, at }: the last probe's answer
  let probing = null;   // the probe in flight, shared by asks that arrive meanwhile

  function runProbe() {
    let timer = null;
    // Not unref'd: it is short and cleared as soon as the probe settles, and an ask is waiting on it.
    const hard = new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); });
    const asked = Promise.resolve().then(() => probe(timeoutMs)).then((ok) => ok === true, () => false);
    return Promise.race([asked, hard]).then((ok) => { clearTimeout(timer); last = { ok, at: now() }; return ok; });
  }

  async function online() {
    try {
      let flag = true;
      try { flag = typeof isOnline === 'function' ? isOnline() !== false : true; } catch (_) { flag = true; }
      // The OS says offline: believed at once, and an older "reachable" is forgotten so the way back is probed.
      if (!flag) { last = null; return false; }
      if (typeof probe !== 'function') return true;
      if (last && now() - last.at < (last.ok ? okTtlMs : failTtlMs)) return last.ok;
      if (!probing) probing = runProbe().finally(() => { probing = null; });
      return await probing;
    } catch (_) { return true; }   // the check itself broke: behave as before it existed
  }
  return online;
}

module.exports = { createOnlineCheck, tcpProbe };
