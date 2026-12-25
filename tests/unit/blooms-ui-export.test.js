'use strict';
// EXPORT-PLACE (BLOOM-UI item 3, 25 Dec): both PDF export buttons of the Bloom's screen said "Saved to
// Desktop" whatever happened. Since EXPORT-DESKTOP the main process writes to the real Desktop, else
// Documents, else the home folder (src/utils/export-dir.js), and its reply says which: { ok, path, place }.
// The buttons now say where the file went. Runs the real src/renderer/js/blooms.js in the small fake DOM.

const path = require('path');
const vm = require('vm');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createDom } = require('../helpers/fake-dom');

const SAMPLE_PATH = 'D:\\Reports\\Exported\\Report.pdf';   // made up

function load(reply) {
  const dom = createDom();
  dom.el('blooms-clo-course').value = '';
  const exported = [];
  const api = {
    blooms: {
      listAnalyses: async () => ({ ok: true, data: [] }),
      exportPdf: async (html) => { exported.push(html); return reply; },
      onSyllabusProgress() {}, onOcrProgress() {},
    },
    cloKb: { stats: async () => ({ ok: false }), get: async () => ({ ok: false }), onProgress() {} },
  };
  const ctx = dom.run('src/renderer/js/blooms.js', { api });
  const M = vm.runInContext('BloomsModule', ctx);
  return { dom, T: M._testing, exported };
}

// the button the result drew (innerHTML is not parsed here): a stand-in with its id inside the box,
// wired by the renderer's own handler code
function button(s, box, id) {
  const b = s.dom.doc.createElement('button');
  b.id = id;
  b.textContent = 'Export PDF';
  box.appendChild(b);
  return b;
}

// the line under the result that names the saved file
const noteText = (box, id) => { const n = box.querySelector('#' + id); return n ? n.textContent : ''; };

const CLO_RESULT = { course_code: 'CSE101', clo_mappings: [
  { question_id: 'Q1', clo_code: 'CLO-Q1', clo_text: 'Explain paging.', bloom_level: 'C2', bloom_name: 'Understand', bloom_levels: ['C2'], confidence: 'high' },
] };
const SYL_RESULT = {
  courseOutcomes: [{ code: 'CO1', text: 'Explain the OSI model.', status: 'ALIGNED', status_reason: 'Taught in Week 1.' }],
  weeklyTopics: [{ week: 'Week 1', topics: 'OSI model' }], alignmentGaps: [],
  summary: { totalCOs: 1, totalWeeks: 1, gapsFound: 0, firmGaps: 0, outcomesToCheck: 0, notEvaluated: 0, overallHealth: 'ALIGNED' },
};

async function exportClo(reply) {
  const s = load(reply);
  const box = s.dom.mount('blooms-clo-result');
  s.T.renderCloMappingResult(CLO_RESULT, box, null);
  const b = button(s, box, 'btn-clo-export-pdf');
  s.T.wireCloExportHandlers(box);
  await b.click();
  return { s, box, b };
}
async function exportSyllabus(reply) {
  const s = load(reply);
  const box = s.dom.mount('syllabus-result');
  s.T.renderSyllabusResult(SYL_RESULT, box);
  const b = button(s, box, 'btn-syllabus-export-pdf');
  s.T.wireSyllabusExportHandlers(box, SYL_RESULT);
  await b.click();
  return { s, box, b };
}

describe('EXPORT-PLACE: the PDF buttons say where the file went', () => {
  for (const [place, said] of [['Documents', 'Saved to Documents'], ['Desktop', 'Saved to Desktop'], ['home folder', 'Saved to your home folder']]) {
    test(`CLO / question mapping PDF, place "${place}"`, async () => {
      const { s, box, b } = await exportClo({ ok: true, path: SAMPLE_PATH, place });
      assert.equal(s.exported.length, 1);
      assert.equal(b.textContent, said);
      assert.ok(noteText(box, 'clo-export-notice').includes(SAMPLE_PATH), 'the full path is shown under the table');
    });
    test(`Syllabus report PDF, place "${place}"`, async () => {
      const { s, box, b } = await exportSyllabus({ ok: true, path: SAMPLE_PATH, place });
      assert.equal(s.exported.length, 1);
      assert.match(s.exported[0], /Syllabus Alignment Report/, 'main.js names the file from this title');
      assert.equal(b.textContent, said);
      assert.ok(noteText(box, 'syllabus-export-notice').includes(SAMPLE_PATH), 'the full path is shown under the report');
    });
  }

  test('a reply without a place never names a folder it did not report', async () => {
    const { b } = await exportSyllabus({ ok: true, path: SAMPLE_PATH });
    assert.equal(b.textContent, 'Saved');
    const clo = await exportClo({ ok: true, filePath: SAMPLE_PATH });
    assert.equal(clo.b.textContent, 'Saved');
    assert.ok(noteText(clo.box, 'clo-export-notice').includes(SAMPLE_PATH), 'filePath is read too');
  });
});
