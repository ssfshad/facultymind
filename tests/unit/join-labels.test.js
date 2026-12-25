'use strict';
// JOIN-LABELS (25 Dec): the marks-sheet join preview (ShadSync import) shows each question as the paper
// numbers it ("S2-Q1" when a section restarts the numbering), its "Or" alternatives with their levels, and
// per row where the CLO came from (printed on the paper, or suggested). Before: it printed 'Q' + num, no
// alternatives, and a note saying every CLO was "suggested from each question's Bloom's level", untrue since
// the printed CLO is used first (BLOOM-P3) and the suggestion goes by shared topic words first (BLOOM-P8).
// Runs the real src/renderer/js/shadsync.js in the small fake DOM on rows shaped like buildJoinPreview's.

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createDom, FakeElement } = require('../helpers/fake-dom');

const ROOT = path.join(__dirname, '..', '..');
if (!FakeElement.prototype.append) FakeElement.prototype.append = function (...nodes) { nodes.forEach(n => this.appendChild(n)); };

// every text in a subtree (the fake DOM keeps textContent apart from children)
const allText = (n) => [n._text || '', ...n.childNodes.map(allText)].filter(Boolean).join(' | ');
const find = (n, pred, out = []) => { if (pred(n)) out.push(n); n.childNodes.forEach(c => find(c, pred, out)); return out; };

function join() {
  return {
    analyses: [{ id: 7, title: 'Mid-term', item_count: 4, created_at: '2026-12-20 10:00:00' }],
    clos: [{ code: 'CLO1', bloom_level: 'C2' }, { code: 'CLO2', bloom_level: 'C3' }, { code: 'CLO3', bloom_level: 'C6' }],
    problems: [],
    paper: {
      id: 7, title: 'Mid-term', total: 25, unused: [],
      questions: [
        { num: '1', label: 'Q1', max_marks: 4, bloom_level: 'C1', text: 'Define encapsulation.', suggested_clo: 'CLO2', clo_source: 'printed', alternatives: null },
        { num: '2', label: 'Q2', max_marks: 5, bloom_level: 'C2', text: 'Explain paging.', suggested_clo: 'CLO1', clo_source: 'suggested', alternatives: null },
        { num: '3', label: 'Q3', max_marks: 8, bloom_level: 'C6', text: 'Design a counter / List flip-flops', suggested_clo: 'CLO3', clo_source: 'suggested',
          alternatives: [{ option: 1, ids: ['Q3(a)'], bloom_level: 'C6', max_marks: 8 }, { option: 2, ids: ['Q3(b)'], bloom_level: 'C1', max_marks: 8 }] },
        { num: '4', label: 'S2-Q1', max_marks: 8, bloom_level: 'C3', text: 'Apply a sort.', suggested_clo: 'CLO2', clo_source: 'suggested', alternatives: null },
      ],
    },
  };
}

function render() {
  const dom = createDom();
  const ctx = dom.run('src/renderer/js/shadsync.js', { api: { shadsync: {} } });
  const M = vm.runInContext('ShadSyncModule', ctx);
  M._testing.setPending({ data: null, fileName: 'marks.xlsx' });
  const parts = [];
  const blocked = M._testing.renderJoin(join(), parts);
  const table = parts.find(p => p.tagName === 'TABLE');
  const rows = table.childNodes.slice(1);   // the first row is the header
  return { parts, rows, blocked };
}

describe('JOIN-LABELS: the join preview shows the paper\'s own question labels', () => {
  test('each row shows the label, not "Q" + the sheet number', () => {
    const { rows } = render();
    const firstCellText = rows.map(r => allText(r.childNodes[0]));
    assert.match(firstCellText[0], /^Q1\b/);
    assert.match(firstCellText[3], /^S2-Q1\b/, 'a restarted section keeps its own label');
    assert.doesNotMatch(firstCellText[3], /^Q4\b/);
  });

  test('a question with "Or" alternatives lists each one, and the Bloom\'s cell gives each level', () => {
    const { rows } = render();
    const q3 = rows[2];
    assert.match(allText(q3.childNodes[0]), /Either Q3\(a\) or Q3\(b\)/);
    assert.equal(allText(q3.childNodes[2]), 'C6 or C1');
    assert.equal(allText(rows[0].childNodes[2]), 'C1', 'a plain question keeps its single level');
  });

  test('each row says where its CLO came from, and a change by the teacher says so', async () => {
    const { rows } = render();
    const source = (r) => find(r, n => n.className === 'ss-join-source')[0];
    assert.equal(source(rows[0])._text, 'Printed on the paper');
    assert.equal(source(rows[0]).dataset.source, 'printed');
    assert.equal(source(rows[1])._text, 'Suggested, please check');
    assert.equal(source(rows[1]).dataset.source, 'suggested');
    const sel = find(rows[1], n => n.className === 'ss-import-clo')[0];
    sel.value = 'CLO2';
    await sel.dispatch('change');
    assert.equal(source(rows[1])._text, 'Your choice');
  });

  test('the note no longer claims every CLO comes from the Bloom\'s level', () => {
    const { parts } = render();
    const text = parts.map(allText).join('\n');
    assert.doesNotMatch(text, /suggested from each question's Bloom's level/);
    assert.match(text, /printed on the paper/i);
    assert.match(text, /words the question shares with each CLO/);
    const src = fs.readFileSync(path.join(ROOT, 'src/renderer/js/shadsync.js'), 'utf8');
    assert.doesNotMatch(src, /'Q' \+ q\.num, 'padding/, 'the old label code is gone');
  });
});
