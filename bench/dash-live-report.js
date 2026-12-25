'use strict';
// Writes docs/DASH-BENCH.md from the result files bench/dash-live.js leaves in bench/results
// (dash-live-claude.json, dash-live-local.json). Run on its own to rebuild the page:
//   node bench/dash-live-report.js
const fs = require('fs');
const path = require('path');

const NAMES = { claude: 'Claude (my login)', local: 'Local model (Ollama)' };
const load = (dir, source) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'dash-live-' + source + '.json'), 'utf8')); } catch (_) { return null; } };
const sorted = (xs) => xs.slice().sort((a, b) => a - b);
// The middle value; with an even count, the mean of the two middle ones.
const median = (xs) => { if (!xs.length) return null; const v = sorted(xs), h = Math.floor(v.length / 2); return v.length % 2 ? v[h] : +((v[h - 1] + v[h]) / 2).toFixed(1); };
const s = (v) => (v == null ? 'n/a' : v + ' s');
const cell = (t) => String(t == null ? '' : t).replace(/\|/g, '/').replace(/\s+/g, ' ').trim();

function write(dir, outFile) {
  const runs = ['claude', 'local'].map((k) => [k, load(dir, k)]).filter(([, r]) => r);
  const L = [];
  L.push('# DASH benchmark: how fast, and how often right', '');
  L.push('Measured in the real app, not in unit tests: `node bench/dash-live.js` starts FacultyMind from the checkout with a',
    'throwaway profile, types each ask into DASH the way its own text box does, answers the approval cards, and checks',
    'the outcome automatically (words in the answer, a file that must now exist, the FacultyMind screen that must now be',
    'open, the buttons a "cannot" must offer). The asks are in `bench/dash-asks.json`.', '');
  if (!runs.length) { L.push('No run has been recorded yet.', ''); fs.writeFileSync(outFile, L.join('\n')); return; }

  L.push('## Summary', '', '| Answering model | Right | Median time to the final line | 90% finished within | Median time to the first words | Run |', '|---|---|---|---|---|---|');
  for (const [k, r] of runs) {
    L.push(`| ${NAMES[k]} | **${r.passed} of ${r.ran}**${r.skipped ? ` (${r.skipped} skipped)` : ''} | ${s(median(r.results.filter((x) => !x.skipped).map((x) => x.done_s)))} | ${s(r.p90_s)} | ${s(median(r.results.filter((x) => !x.skipped && x.first_s != null).map((x) => x.first_s)))} | ${r.date.slice(0, 10)}, commit \`${r.commit}\`, ${cell(r.machine.cpu)}, ${r.machine.ram_gb} GB RAM |`);
  }
  for (const k of ['claude', 'local']) if (!runs.some(([x]) => x === k)) L.push(`| ${NAMES[k]} | not measured yet | | | | run \`node bench/dash-live.js --source ${k}\`${k === 'local' ? ' on a PC with Ollama and its model' : ''} |`);
  L.push('');

  const groups = [...new Set(runs.flatMap(([, r]) => r.results.map((x) => x.group)))];
  L.push('## By kind of ask', '', '| Kind | ' + runs.map(([k]) => `${NAMES[k]}: right | median`).join(' | ') + ' |', '|---|' + runs.map(() => '---|---|').join(''));
  for (const g of groups) {
    const cols = runs.map(([, r]) => { const xs = r.results.filter((x) => x.group === g && !x.skipped); return xs.length ? `${xs.filter((x) => x.pass).length} of ${xs.length} | ${s(median(xs.map((x) => x.done_s)))}` : 'skipped | '; });
    L.push(`| ${g} | ${cols.join(' | ')} |`);
  }
  L.push('');

  for (const [k, r] of runs) {
    L.push(`## Every ask: ${NAMES[k]}`, '', '| Ask | Route | Model steps | Screenshot | First words | Done | Result |', '|---|---|---|---|---|---|---|');
    for (const x of r.results) {
      if (x.skipped) { L.push(`| ${cell(x.ask)} | | | | | | skipped (${x.skipped}) |`); continue; }
      L.push(`| ${cell(x.ask)} | ${cell(x.route)}${x.handedOver ? ' (handed over by the answer)' : ''} | ${x.steps} | ${x.looked ? 'yes' : 'no'} | ${s(x.first_s)} | ${s(x.done_s)} | ${x.pass ? 'right' : 'WRONG: ' + cell(x.why.join('; '))} |`);
    }
    L.push('');
  }

  L.push('## What these numbers do and do not show', '',
    '- "Right" is an automatic check, not a person\'s judgement of the wording.',
    '- The asks were written by the developer. A teacher\'s own phrasing will do worse than a list the developer chose.',
    '- One PC, one network, one run. The web asks depend on the network and on the day.',
    '- Times vary from run to run, most where the model writes a long piece (a document, a web answer): on 25 Dec 2026 the same Word-document ask took 7 s in one run and 17 s in the next.',
    '- "Screenshot: no" means the task was done without sending a picture of the screen to the model: faster, and nothing on screen leaves the PC.',
    '- One ask works through another program\'s window (the Calculator). Tasks inside the owner\'s own programs (a browser signed in to their accounts, their mail) are not in this list: they cannot be checked without touching them.', '');
  fs.writeFileSync(outFile, L.join('\n'));
}

module.exports = { write };
if (require.main === module) write(path.join(__dirname, 'results'), path.join(__dirname, '..', 'docs', 'DASH-BENCH.md'));
