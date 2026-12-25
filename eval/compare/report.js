'use strict';
// AI-COMPARE: numbers per cell, merging with earlier runs, and the table a supervisor reads (eval/COMPARISON.md).
// Pure functions; eval/compare.js does the file and model work.

const SIDES = ['rules', 'cloud', 'local'];
const SIDE_TITLE = { rules: 'Rules alone (no model)', cloud: 'Claude (signed-in login)', local: 'Local model (Ollama)' };
const FILL_LOCAL = 'run `npm run compare` on a PC with Ollama running';

/** Nearest-rank percentile of a list of numbers (p in 0..100); null for an empty list. */
function percentile(xs, p) {
  const s = xs.filter(x => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * s.length));
  return s[Math.min(rank, s.length) - 1];
}

/** Seconds per item and items per minute from per-item milliseconds (items answered one after another). */
function timing(msList) {
  const ms = msList.filter(x => Number.isFinite(x));
  const total = ms.reduce((a, b) => a + b, 0);
  const r2 = (x) => (x == null ? null : Math.round(x / 10) / 100);
  return {
    medianS: r2(percentile(ms, 50)),
    p90S: r2(percentile(ms, 90)),
    perMin: total > 0 ? Math.round((ms.length / (total / 60000)) * 10) / 10 : null,
  };
}

const cellKey = (task, side) => `${task}/${side}`;

/**
 * Merge this run's cells into the stored ones. A side that was not run now keeps its earlier cells, so the
 * cloud half and the local half can be measured on different days and machines.
 */
function merge(stored, run) {
  const out = { ...(stored && typeof stored === 'object' ? stored : {}) };
  out.cells = { ...((stored && stored.cells) || {}) };
  out.tasks = run.tasks || out.tasks || [];
  for (const c of run.cells) out.cells[cellKey(c.task, c.side)] = c;
  out.updated = run.at;
  return out;
}

const pct = (k, n) => (n ? `${(100 * k / n).toFixed(1)}%` : 'n/a');
const s = (x) => (x == null ? 'n/a' : `${x.toFixed(1)} s`);

function cellText(c) {
  if (!c) return 'not run yet';
  if (c.status === 'not-sent') return 'not sent to a cloud model (by design)';
  if (c.status === 'not-measured') return `not measured on this machine (${c.side === 'local' ? FILL_LOCAL : (c.note || 'unavailable')})`;
  if (c.status === 'not-applicable') return c.note || 'n/a';
  const parts = [];
  const unit = c.timeUnit || 'item';
  const of = c.unit ? ` ${c.unit}` : '';
  if (c.n != null && c.correct != null) parts.push(`${c.test ? 'dev ' : ''}**${pct(c.correct, c.n)}** (${c.correct}/${c.n}${of})`);
  else if (c.n != null) parts.push(`n = ${c.n}`);
  if (c.test && c.test.n) parts.push(`held-out test ${c.test.correct}/${c.test.n} (${pct(c.test.correct, c.test.n)})`);
  if (c.firstMedianS != null) parts.push(`first text median ${s(c.firstMedianS)}, p90 ${s(c.firstP90S)}`);
  if (c.medianS != null) parts.push(`${c.firstMedianS != null ? 'whole answer' : `per ${unit}`} median ${s(c.medianS)}, p90 ${s(c.p90S)}`);
  if (c.perMin != null) parts.push(`${c.perMin} ${unit}s/min`);
  if (c.timeouts || c.errors) parts.push(`${c.timeouts || 0} timeouts, ${c.errors || 0} failed calls`);
  if (c.status === 'stopped') parts.push(`stopped early: ${c.note}`);
  return parts.join('<br>');
}

function provenance(c) {
  if (!c || !c.machine) return '';
  const m = c.machine;
  return `${m.name} (${m.cpu}, ${m.cores} threads, ${m.ramGb} GB RAM), ${String(c.date).slice(0, 16).replace('T', ' ')} UTC, commit ${c.commit}` +
    (c.model ? `, model ${c.model}` : '') + (c.calls != null ? `, ${c.calls} model calls${c.cached ? ` (${c.cached} answers reused from an earlier run)` : ''}` : '');
}

/** eval/COMPARISON.md from the merged store. */
function render(store) {
  const cells = store.cells || {};
  const tasks = store.tasks || [];
  const L = [];
  L.push('# Cloud and local AI, measured on the same tasks');
  L.push('');
  L.push('Written by `npm run compare` (eval/compare.js); raw numbers in `eval/comparison.json`. Plain-language summary: `docs/AI-COMPARISON.md`.');
  L.push('');
  L.push('Every task uses the synthetic evaluation data only (no student appears in any of it). Claude is reached the way the app reaches it by default: ' +
    'through the model router (which removes student identifiers before anything leaves the computer) and the signed-in `claude` command-line tool. ' +
    'The local model is reached through Ollama, as the app does. Times are seconds per item, items sent one after another (as the app sends them); ' +
    'p90 = 90th percentile. A cell that was not run on this machine says so.');
  const localCells = Object.values(cells).filter(c => c.side === 'local');
  if (!localCells.length || localCells.every(c => c.status === 'not-measured')) {
    L.push('');
    L.push(`**The local column is not measured yet: ${FILL_LOCAL}.** \`npm run compare -- --only local\` measures only that half and keeps the Claude numbers.`);
  }
  if ((store.notes || []).length) {   // decisions taken from these numbers (kept in comparison.json, carried by merge)
    L.push('');
    L.push('**How the app uses these numbers**');
    L.push('');
    for (const n of store.notes) L.push(`- ${n}`);
  }
  L.push('');
  L.push(`| Task | ${SIDES.map(sd => SIDE_TITLE[sd]).join(' | ')} |`);
  L.push(`|---|${SIDES.map(() => '---').join('|')}|`);
  for (const t of tasks) L.push(`| ${t.title} | ${SIDES.map(sd => cellText(cells[cellKey(t.id, sd)])).join(' | ')} |`);
  L.push('');
  L.push('Where measured on');
  L.push('');
  const measured = (c) => c && c.machine && (c.status === 'measured' || c.status === 'stopped');
  for (const sd of SIDES) {
    const one = tasks.map(t => cells[cellKey(t.id, sd)]).find(measured);
    L.push(`- ${SIDE_TITLE[sd]}: ${one ? provenance({ ...one, calls: sd === 'rules' ? null : tasks.reduce((a, t) => a + ((cells[cellKey(t.id, sd)] || {}).calls || 0), 0), cached: 0 }) : 'not measured yet'}`);
  }
  L.push('');
  L.push('## Details');
  for (const t of tasks) {
    L.push('');
    L.push(`### ${t.title}`);
    L.push('');
    if (t.about) { L.push(t.about); L.push(''); }
    for (const sd of SIDES) {
      const c = cells[cellKey(t.id, sd)];
      if (!c) continue;
      L.push(`**${SIDE_TITLE[sd]}**: ${cellText(c).replace(/<br>/g, '; ')}`);
      if (c.note && c.status !== 'not-measured' && c.status !== 'not-applicable') L.push(`${c.note}`);
      for (const d of c.details || []) L.push(`- ${d}`);
      if ((c.failures || []).length) {
        L.push('');
        L.push(`Failures (dev split only; ${c.failures.length}):`);
        for (const f of c.failures.slice(0, 40)) L.push(`- ${f}`);
        if (c.failures.length > 40) L.push(`- … ${c.failures.length - 40} more in eval/comparison.json`);
      }
      if (measured(c) && sd !== 'rules') L.push(`_Measured: ${provenance(c)}._`);
      L.push('');
    }
  }
  L.push('## What these numbers do not show');
  L.push('');
  L.push('- The data is synthetic and was written by the same author as the rules, so the rules are favoured on it, most of all on the dev split they were tuned on. Real teacher papers will score lower for every column.');
  L.push('- One machine and one network per column. Claude\'s times include starting the command-line tool for every call, as in the app.');
  L.push('- Accuracy on the dev split is listed with its failures; the held-out test split is run once and reported as counts only (QUALITY.md).');
  L.push('');
  return L.join('\n');
}

module.exports = { percentile, timing, merge, render, cellText, cellKey, SIDES, SIDE_TITLE, FILL_LOCAL };
