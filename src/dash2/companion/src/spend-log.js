'use strict';
// Every model call, with its tokens and price, on this machine only (spend.jsonl). Unlike the usage ledger,
// which has one row per feature step and the waits a person feels, this has one row per real call to a
// model, taken at the single place the calls are made (src/ai.js), so nothing is missed.
//
// costUsd is what the call would cost at API prices. Through Claude Code it is the figure the tool itself
// reports; on a Pro login nothing is billed per token, the calls count against the plan's limits instead.
const fs = require('fs');
const path = require('path');
const { estimateCost } = require('../../src/model-policy');

const MAX_BYTES = 4 * 1024 * 1024;

function num(n) { n = Number(n); return Number.isFinite(n) && n > 0 ? n : 0; }

function createSpendLog({ file, now = () => Date.now(), log = () => {} } = {}) {
  // call: { feature, model, via, usage, costUsd, ms, ok, error, why, warm }
  function record(call) {
    if (!file || !call) return null;
    const u = call.usage || {};
    const row = {
      at: new Date(now()).toISOString(),
      feature: String(call.feature || 'other'),
      model: String(call.model || ''),
      via: String(call.via || ''),
      in: num(u.input_tokens), out: num(u.output_tokens), cacheRead: num(u.cache_read_input_tokens), cacheWrite: num(u.cache_creation_input_tokens),
      ms: num(call.ms), ok: call.ok !== false,
    };
    if (call.error) row.error = String(call.error).slice(0, 40);
    if (call.why) row.why = String(call.why).slice(0, 40);
    const cost = typeof call.costUsd === 'number' ? call.costUsd : estimateCost(row.model, call.usage);
    row.costUsd = cost == null ? null : Math.round(cost * 1e6) / 1e6;
    row.costKnown = cost != null;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      try { if (fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, file + '.old'); } catch (_) { /* no file yet */ }
      fs.appendFileSync(file, JSON.stringify(row) + '\n');
    } catch (e) { log('spend log: ' + e.message); }
    return row;
  }

  function read() {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return []; }
    const rows = [];
    for (const l of text.split('\n')) { if (!l) continue; try { rows.push(JSON.parse(l)); } catch (_) { /* a torn line */ } }
    return rows;
  }

  const blank = () => ({ calls: 0, failed: 0, in: 0, out: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, costUsd: 0, unpriced: 0 });
  function add(t, r) {
    t.calls++; if (!r.ok) t.failed++;
    t.in += r.in || 0; t.out += r.out || 0; t.cacheRead += r.cacheRead || 0; t.cacheWrite += r.cacheWrite || 0;
    t.tokens = t.in + t.out + t.cacheRead + t.cacheWrite;
    if (r.costUsd != null) t.costUsd += r.costUsd; else t.unpriced++;
  }
  const round = (t) => Object.assign(t, { costUsd: Math.round(t.costUsd * 10000) / 10000 });

  // Totals for today, the last 7 days and everything kept, plus the split by model and feature (last 7 days)
  // and the last 14 days one by one.
  function summary() {
    const rows = read();
    const t0 = now();
    const day = (iso) => String(iso).slice(0, 10);
    const startOfToday = new Date(t0); startOfToday.setHours(0, 0, 0, 0);
    const today = blank(), week = blank(), all = blank();
    const byModel = {}, byFeature = {}, byDay = {};
    for (const r of rows) {
      const at = Date.parse(r.at); if (!Number.isFinite(at)) continue;
      add(all, r);
      if (at >= startOfToday.getTime()) add(today, r);
      if (t0 - at <= 7 * 86400000) {
        add(week, r);
        add(byModel[r.model || '?'] = byModel[r.model || '?'] || blank(), r);
        add(byFeature[r.feature || '?'] = byFeature[r.feature || '?'] || blank(), r);
      }
      if (t0 - at <= 14 * 86400000) { const k = new Date(at).toLocaleDateString('en-CA'); add(byDay[k] = byDay[k] || blank(), r); }
    }
    const list = (o) => Object.entries(o).map(([name, v]) => Object.assign({ name }, round(v))).sort((a, b) => b.costUsd - a.costUsd);
    return {
      today: round(today), week: round(week), all: round(all),
      byModel: list(byModel), byFeature: list(byFeature),
      byDay: Object.entries(byDay).map(([date, v]) => Object.assign({ date }, round(v))).sort((a, b) => a.date.localeCompare(b.date)),
      since: rows.length ? rows[0].at : null,
    };
  }

  return { record, read, summary };
}

module.exports = { createSpendLog };
