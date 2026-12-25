/**
 * shadsync.js — ShadSync Module Renderer Logic
 */

'use strict';

const ShadSyncModule = (() => {

  // Messages use the app's toast (diu-portal.js), never a blocking alert box.
  const toast = (msg, type = '', ms = 4000) => (typeof diuToast === 'function' ? diuToast(msg, type, ms) : console.warn(msg));

  const viewContent = document.getElementById('shadsync-content');
  const viewLoading = document.getElementById('shadsync-loading');
  const courseSel   = document.getElementById('shadsync-course-sel');

  let listenersBound = false;
  async function init() {
    if (!listenersBound) {
      setupListeners();
      listenersBound = true;
    }
    await loadCourses();
    const active = courseSel.value;
    if(active) {
      await loadAttainment(active);
    }
  }

  function setupListeners() {
    document.getElementById('btn-shadsync-refresh')?.addEventListener('click', () => {
       if(courseSel.value) loadAttainment(courseSel.value);
    });
    courseSel?.addEventListener('change', (e) => loadAttainment(e.target.value));

    // Data Manager Modal
    document.getElementById('btn-shadsync-manage')?.addEventListener('click', () => {
      try {
        const modal = document.getElementById('modal-shadsync-data');
        if (!modal) throw new Error("Modal HTML not found in document");
        modal.classList.remove('hidden');
        renderDataForm();
      } catch (err) {
        toast('The Manage Data form could not open. Restart FacultyMind, then try again.', 'error', 6000);
      }
    });
    document.getElementById('btn-ss-cancel')?.addEventListener('click', () => {
      document.getElementById('modal-shadsync-data').classList.add('hidden');
    });
    document.getElementById('ss-data-type')?.addEventListener('change', renderDataForm);
    document.getElementById('btn-ss-save')?.addEventListener('click', handleDataSave);
    
    // BAETE Export
    document.getElementById('btn-shadsync-report')?.addEventListener('click', exportBaete);

    // Marks sheet import
    document.getElementById('btn-shadsync-import')?.addEventListener('click', () => document.getElementById('ss-import-file')?.click());
    document.getElementById('ss-import-file')?.addEventListener('change', onImportFileChosen);
    document.getElementById('btn-ss-import-cancel')?.addEventListener('click', closeImport);
    document.getElementById('btn-ss-import-confirm')?.addEventListener('click', confirmImport);
  }

  async function loadCourses() {
    // We can piggy-back off the schedule system or do a blank check for schedule:get for unique courses
    const res = await window.api.schedule.get();
    if(res.ok) {
       const uniqueCourses = [];
       const seen = new Set();
       const add = (code) => {
         const id = String(code || '').toUpperCase();
         if (id && !seen.has(id)) { seen.add(id); uniqueCourses.push({ id }); }
       };
       res.data.forEach(cls => { if (cls.course_id) add(cls.course_code); });
       try {
         const all = await window.api.diu.courses();
         if (all && all.ok) all.courses.forEach(c => add(c.code));
       } catch (_) {}
       courseSel.innerHTML = uniqueCourses.length 
         ? uniqueCourses.map(c => `<option value="${esc(c.id)}">${esc(c.id)}</option>`).join('')
         : '<option value="">No courses available</option>';
       
       // Force ICE301 if it's there
       if(uniqueCourses.find(c => c.id === 'ICE301')) courseSel.value = 'ICE301';
    }
  }

  async function loadAttainment(courseCode) {
    viewContent.classList.add('hidden');
    viewLoading.classList.remove('hidden');

    const res = await window.api.shadsync.attainment(courseCode);
    
    viewLoading.classList.add('hidden');
    viewContent.classList.remove('hidden');

    if(!res.ok) {
      // SWEEP-EMPTY: a plain sentence with the next step, never the raw error (and never as HTML)
      const msg = el('div', /locked/i.test(String(res.error || ''))
        ? 'FacultyMind is locked. Enter your PIN, then press Refresh Data.'
        : 'The attainment for ' + (courseCode || 'this course') + ' could not be worked out. Check that the course has students and marks (Manage Data), then press Refresh Data.',
        'color:var(--danger);font-size:13px');
      document.getElementById('shadsync-clo-list').replaceChildren(msg);
      return;
    }

    renderAttainment(res.data);
    loadExplanation(courseCode);
  }

  // ── Weak-CLO explanation (local AI, fact-checked; code-written fallback) ──
  let explainPending = null;   // promise of the explanation being fetched, so the PDF can wait for it
  let explainSeq = 0;

  function loadExplanation(courseCode) {
    const card = document.getElementById('shadsync-explain-card');
    const box = document.getElementById('shadsync-explain');
    if (!card || !box || !window.api.shadsync.explain) return;
    const seq = ++explainSeq;
    card.classList.remove('hidden');
    box.replaceChildren(el('div', 'Working out why the weak CLOs are weak… (local AI)', 'color:var(--text-secondary);font-size:13px'));
    explainPending = window.api.shadsync.explain(courseCode).then(res => {
      if (seq !== explainSeq) return;   // the teacher switched course meanwhile
      renderExplanation(res);
    }).catch(e => { if (seq === explainSeq) renderExplanation({ ok: false, error: e.message }); });
    return explainPending;
  }

  function renderExplanation(res) {
    const card = document.getElementById('shadsync-explain-card');
    const box = document.getElementById('shadsync-explain');
    if (!res || !res.ok) {
      box.replaceChildren(el('div', 'Could not explain the results: ' + ((res && res.error) || 'unknown error'), 'color:var(--danger);font-size:13px'));
      return;
    }
    const d = res.data;
    if (d.source === 'none') { card.classList.add('hidden'); box.replaceChildren(); return; }
    const parts = [el('p', d.summary, 'margin:0 0 10px;font-weight:600')];
    d.clos.forEach(c => {
      const item = el('div', null, 'padding:8px 0;border-top:1px solid var(--border-light)');
      item.append(el('div', c.code, 'font-weight:700;color:var(--danger)'));
      item.append(el('div', c.why, 'margin:4px 0;font-size:13px'));
      const ul = el('ul', null, 'margin:4px 0 0 18px;padding:0;font-size:13px');
      (c.actions || []).forEach(a => ul.append(el('li', a)));
      item.append(ul);
      parts.push(item);
    });
    const label = d.source === 'ai'
      ? 'Written by the local AI; every number checked against the attainment data.'
      : 'Written from the attainment figures (no AI). ' + (d.note || '');
    parts.push(el('div', label, 'margin-top:8px;font-size:11px;color:var(--text-secondary)'));
    box.replaceChildren(...parts);
  }

  function renderAttainment(data) {
    // CLO list with animated progress bars
    const cloHtml = Object.entries(data.clo).map(([code, clo], idx) => {
      const isRed = clo.below_threshold;
      const isAmber = !isRed && (clo.avg < 65);
      let colorClass = 'success';
      if(isRed) colorClass = 'danger';
      else if(isAmber) colorClass = 'warning';
      
      // UI-DARK pass 2: sentence case and the warning icon, in the sheet's danger colour (design.css)
      const badge = isRed ? `<span class="ss-below-badge">${typeof window.fmIcon === 'function' ? window.fmIcon('alert') : ''}Below threshold</span>` : '';
      
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border-light)">
           <div><strong>${code}</strong> ${badge}</div>
           <div style="display:flex;align-items:center;gap:12px;">
             <div style="width:120px;height:6px;background:var(--border-primary,rgba(255,255,255,0.1));border-radius:99px;overflow:hidden;">
               <div class="ss-progress-fill" data-width="${clo.avg}" style="height:100%;width:0;border-radius:99px;background:var(--${colorClass});transition:width 600ms cubic-bezier(0.4,0,0.2,1) ${idx * 80}ms;"></div>
             </div>
             <span style="font-weight:600;color:var(--${colorClass});min-width:44px;text-align:right;font-variant-numeric:tabular-nums;">${clo.avg}%</span>
           </div>
        </div>
      `;
    }).join('');
    document.getElementById('shadsync-clo-list').innerHTML = cloHtml ||
      '<div style="color:var(--text-secondary);font-size:13px">No CLOs for this course. Its marks sheet maps assessments to COs directly; see CO &amp; PO attainment.</div>';

    // Animate progress bars on mount
    requestAnimationFrame(() => {
      document.querySelectorAll('.ss-progress-fill').forEach(bar => {
        bar.style.width = bar.dataset.width + '%';
      });
    });

    // CO List
    const coHtml = Object.entries(data.co).map(([code, co]) => {
      const colorClass = co.below_threshold ? 'danger' : 'success';
      return `<div class="co-po-row">
         <span class="co-label">${code}</span>
         <span class="co-value" style="color:var(--${colorClass})">${co.avg === null ? 'no data' : co.avg + '%'}</span>
      </div>`;
    }).join('');
    document.getElementById('shadsync-co-list').innerHTML = coHtml;

    // PO List
    const poHtml = Object.entries(data.po).map(([code, po]) => {
      const colorClass = po.below_threshold ? 'danger' : 'success';
      return `<div class="co-po-row">
         <span class="co-label">${code}</span>
         <span class="co-value" style="color:var(--${colorClass})">${po.avg === null ? 'no data' : po.avg + '%'}</span>
      </div>`;
    }).join('');
    document.getElementById('shadsync-po-list').innerHTML = poHtml;
    
    // At-Risk
    const riskRow = (code, o) => {
       const topFail = o.students_below.slice(0, 5).map(s => `${esc(s.name)} (${s.pct}%)`).join(', ');
       return `
         <div class="at-risk-row">
            <strong>${esc(code)} (${o.avg}%)</strong> — ${o.below_count} students critically below threshold.
            <span class="at-risk-detail">${topFail}</span>
         </div>
       `;
    };
    const atRiskHtml = [
      ...Object.entries(data.clo).filter(([, clo]) => clo.below_threshold).map(([code, clo]) => riskRow(code, clo)),
      // COs computed straight from a marks sheet carry their own below-threshold lists
      ...Object.entries(data.co).filter(([, co]) => co.below_threshold && co.students_below && co.students_below.length).map(([code, co]) => riskRow(code, co)),
    ].join('') || `<div class="at-risk-empty"><span class="at-risk-check">${typeof window.fmIcon === 'function' ? window.fmIcon('check') : ''}</span> No CLO is below the attainment threshold.</div>`;
    
    document.getElementById('shadsync-at-risk').innerHTML = atRiskHtml;
  }

  // ── Data Manager Forms ──────────────────────────────────────────

  function renderDataForm() {
    try {
      const type = document.getElementById('ss-data-type').value;
      const container = document.getElementById('ss-form-container');
      const courseId = courseSel.value || '';
      // BUG-SS6: pick the course from the existing ones (free text gave raw FOREIGN KEY errors)
      const courseField = `<div class="form-row"><label>Course</label><select id="ss-cid">${
        [...courseSel.options].filter(o => o.value).map(o => `<option value="${escAttr(o.value)}"${o.value === courseId ? ' selected' : ''}>${escAttr(o.textContent)}</option>`).join('')
      }</select></div>`;
    
    let html = '';
    if (type === 'student') html = `
      ${courseField}
      <div class="form-row"><label>Student ID</label><input type="text" id="ss-s-id" placeholder="e.g. S001" /></div>
      <div class="form-row"><label>Student Name</label><input type="text" id="ss-s-name" placeholder="John Doe" /></div>
      <div class="form-row"><label>Enrollment No</label><input type="text" id="ss-s-en" placeholder="e.g. E001" /></div>
    `;
    else if (type === 'marks') html = `
      ${courseField}
      <div class="form-row"><label>Student number in this course (1, 2, 3 …)</label><input type="number" id="ss-m-id" /></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
         <div class="form-row"><label>Q1</label><input type="number" id="ss-m-q1" value="0"/></div>
         <div class="form-row"><label>Q2</label><input type="number" id="ss-m-q2" value="0"/></div>
         <div class="form-row"><label>Midterm</label><input type="number" id="ss-m-mid" value="0"/></div>
         <div class="form-row"><label>Final</label><input type="number" id="ss-m-fin" value="0"/></div>
         <div class="form-row"><label>Assignment</label><input type="number" id="ss-m-ass" value="0"/></div>
         <div class="form-row"><label>Lab</label><input type="number" id="ss-m-lab" value="0"/></div>
      </div>
    `;
    else if (type === 'attendance') html = `
      ${courseField}
      <div class="form-row"><label>Student number in this course (1, 2, 3 …)</label><input type="number" id="ss-a-id" /></div>
      <div class="form-row"><label>Date (YYYY-MM-DD)</label><input type="text" id="ss-a-dt" value="${new Date().toISOString().split('T')[0]}" /></div>
      <div class="form-row"><label>Present</label><select id="ss-a-p"><option value="1">Yes</option><option value="0">No</option></select></div>
    `;
    else if (type === 'clo') html = `
      ${courseField}
      <div class="form-row"><label>CLO Code</label><input type="text" id="ss-c-code" placeholder="CLO1" /></div>
      <div class="form-row"><label>Description</label><textarea id="ss-c-desc" rows="2"></textarea></div>
      <div class="form-row"><label>Bloom's Level</label><select id="ss-c-bl">
        <option value="Remember">Remember</option><option value="Understand">Understand</option>
        <option value="Apply">Apply</option><option value="Analyze">Analyze</option>
        <option value="Evaluate">Evaluate</option><option value="Create">Create</option>
      </select></div>
    `;
    else if (type === 'co') html = `
      ${courseField}
      <div class="form-row"><label>CO Code</label><input type="text" id="ss-o-code" placeholder="CO1" /></div>
      <div class="form-row"><label>Description</label><textarea id="ss-o-desc" rows="2"></textarea></div>
    `;
    else if (type === 'po') html = `
      <div class="form-row"><label>PO Code</label><input type="text" id="ss-p-code" placeholder="PO1" /></div>
      <div class="form-row"><label>Category</label><input type="text" id="ss-p-cat" placeholder="Engineering Knowledge" /></div>
      <div class="form-row"><label>Description</label><textarea id="ss-p-desc" rows="2"></textarea></div>
    `;
    container.innerHTML = html;
    } catch (e) {
      toast("Error generating form: " + e.message, 'error', 6000);
    }
  }

  function escAttr(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Required fields per record type: [element id, what to tell the teacher]
  const REQUIRED = {
    student:    [['ss-s-id', 'Student ID'], ['ss-s-name', 'Student name']],
    marks:      [['ss-m-id', 'Student number']],
    attendance: [['ss-a-id', 'Student number'], ['ss-a-dt', 'Date']],
    clo:        [['ss-c-code', 'CLO code']],
    co:         [['ss-o-code', 'CO code']],
    po:         [['ss-p-code', 'PO code']],
  };

  async function handleDataSave() {
    const type = document.getElementById('ss-data-type').value;
    const btn = document.getElementById('btn-ss-save');
    const missing = (REQUIRED[type] || []).filter(([id]) => !String(document.getElementById(id)?.value ?? '').trim()).map(([, label]) => label);
    if (type !== 'po' && !document.getElementById('ss-cid')?.value) missing.unshift('Course');
    if (missing.length) { toast('Please fill in: ' + missing.join(', ') + '.'); return; }
    if (type === 'attendance' && !/^\d{4}-\d{2}-\d{2}$/.test(document.getElementById('ss-a-dt').value.trim())) {
      toast('Write the date as YYYY-MM-DD, for example 2026-12-13.'); return;
    }
    btn.textContent = 'Saving...';
    btn.disabled = true;

    try {
      let res;
      if (type === 'student') {
        res = await window.api.shadsync.saveStudent({
           courseId: document.getElementById('ss-cid').value,
           studentId: document.getElementById('ss-s-id').value,
           name: document.getElementById('ss-s-name').value,
           enrollmentNo: document.getElementById('ss-s-en').value
        });
      } else if (type === 'marks') {
        res = await window.api.shadsync.saveMarks({
           studentId: parseInt(document.getElementById('ss-m-id').value),
           courseId: document.getElementById('ss-cid').value,
           q1: parseFloat(document.getElementById('ss-m-q1').value),
           q2: parseFloat(document.getElementById('ss-m-q2').value),
           midterm: parseFloat(document.getElementById('ss-m-mid').value),
           final: parseFloat(document.getElementById('ss-m-fin').value),
           assignment: parseFloat(document.getElementById('ss-m-ass').value),
           lab: parseFloat(document.getElementById('ss-m-lab').value),
        });
      } else if (type === 'attendance') {
        res = await window.api.shadsync.saveAttendance({
           studentId: parseInt(document.getElementById('ss-a-id').value),
           courseId: document.getElementById('ss-cid').value,
           date: document.getElementById('ss-a-dt').value,
           present: parseInt(document.getElementById('ss-a-p').value)
        });
      } else if (type === 'clo') {
        res = await window.api.shadsync.saveClo({
           courseId: document.getElementById('ss-cid').value,
           code: document.getElementById('ss-c-code').value,
           description: document.getElementById('ss-c-desc').value,
           bloomLevel: document.getElementById('ss-c-bl').value
        });
      } else if (type === 'co') {
        res = await window.api.shadsync.saveCo({
           courseId: document.getElementById('ss-cid').value,
           code: document.getElementById('ss-o-code').value,
           description: document.getElementById('ss-o-desc').value
        });
      } else if (type === 'po') {
        res = await window.api.shadsync.savePo({
           code: document.getElementById('ss-p-code').value,
           category: document.getElementById('ss-p-cat').value,
           description: document.getElementById('ss-p-desc').value
        });
      }

      if(!res.ok) toast(window.plainErrorText(res.error, 'The record was not saved. Check the fields, then press Save Record again.'), 'error', 6000);
      else {
         document.getElementById('modal-shadsync-data').classList.add('hidden');
         if(courseSel.value) loadAttainment(courseSel.value);
      }
    } catch(e) {
      toast(window.plainErrorText(e && e.message, 'The record was not saved. Check the fields, then press Save Record again.'), 'error', 6000);
    }
    
    btn.textContent = 'Save Record';
    btn.disabled = false;
  }

  // ── BAETE PDF Export ──────────────────────────────────────────

  async function exportBaete() {
    const btn = document.getElementById('btn-shadsync-report');
    // EXPORT-LABEL (25 Dec): after one export the button read "Export BAETE Report" with no icon, wider than
    // before, so the whole header row shifted. Its own icon and words come back instead.
    const label = btn.innerHTML;
    btn.textContent = 'Exporting...';
    btn.disabled = true;
    
    // The weak-CLO explanation is part of the report: wait for it if it is still being written
    if (explainPending) { btn.textContent = 'Waiting for the explanation...'; try { await explainPending; } catch (_) {} btn.textContent = 'Exporting...'; }
    // Grab the rendered html content of the dashboard + report headers
    const dashboardHtml = document.getElementById('shadsync-content').innerHTML;
    // We render it to a string and send it to main.js printToPDF
    const fullHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <style>
          body { font-family: sans-serif; color: #000; padding: 40px; }
          .card { border: 1px solid #ccc; padding: 20px; border-radius: 8px; margin-bottom: 20px; page-break-inside: avoid; }
          h2, h3, h4 { color: #333; }
          .success { color: green; }
          .warning { color: orange; }
          .danger { color: red; }
          .footer { margin-top: 40px; font-size: 10px; color: #666; text-align: center; border-top: 1px solid #ddd; padding-top: 10px;}
        </style>
      </head>
      <body>
        <div>
           <h2>BAETE Compliance Status Report</h2>
           <p>Course: <strong>${courseSel.value}</strong> | Date Generated: ${new Date().toLocaleDateString()}</p>
        </div>
        <hr style="margin-bottom:30px;" />
        ${dashboardHtml}
        
        <div class="footer">Powered by ShadSync OBE Engine within FacultyMind</div>
      </body>
    `;

    let res;
    try { res = await window.api.shadsync.exportPdf(fullHtml); }
    catch (_) { res = { ok: false, error: '' }; }   // the button never stays disabled on "Exporting..."
    btn.innerHTML = label;
    btn.disabled = false;
    
    // SWEEP-TEXT: say where the PDF went (the reply names the place: Desktop, Documents or home
    // folder) and never show a raw error; export-dir's own message is already a plain sentence.
    if (res.ok) toast('BAETE report saved to your ' + (res.place || 'computer') + ': ' + res.path, 'success', 8000);
    else toast(/^The report could not be saved/.test(String(res.error || '')) ? res.error : 'The BAETE report could not be saved as a PDF. Press Export again; if it fails again, restart FacultyMind.', 'error', 6000);
  }

  // ── Marks sheet import ──────────────────────────────────────────
  // Flow: choose file -> dry run (counts + column definitions, no student data) -> confirm -> import.
  // Everything from the sheet is untrusted text: it is only ever inserted with textContent.

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function el(tag, text, style) {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (style) n.style.cssText = style;
    return n;
  }

  let pendingImport = null; // { data: Uint8Array, fileName, code, analysisId, cloChoice }

  function closeImport() {
    document.getElementById('modal-shadsync-import')?.classList.add('hidden');
    pendingImport = null;
  }

  function showImportMessage(text, isError) {
    const body = document.getElementById('ss-import-body');
    body.replaceChildren(el('p', text, isError ? 'color:var(--danger)' : 'color:var(--text-secondary)'));
    const confirm = document.getElementById('btn-ss-import-confirm');
    confirm.disabled = true;
    confirm.classList.add('hidden'); // messages and results have nothing left to confirm
    document.getElementById('btn-ss-import-cancel').textContent = 'Close';
  }

  async function onImportFileChosen(e) {
    const input = e.target;
    const file = input.files && input.files[0];
    input.value = ''; // allow choosing the same file again
    if (!file) return;
    const modal = document.getElementById('modal-shadsync-import');
    modal.classList.remove('hidden');
    document.getElementById('btn-ss-import-cancel').textContent = 'Cancel';
    if (!/\.(xls|xlsx)$/i.test(file.name)) return showImportMessage('Choose an .xls or .xlsx marks sheet.', true);
    if (file.size > 20 * 1024 * 1024) return showImportMessage('That file is larger than 20 MB.', true);
    showImportMessage('Reading the sheet…');
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      pendingImport = { data, fileName: file.name, code: null };
      const res = await window.api.shadsync.importMarksSheet({ data, fileName: file.name, dryRun: true });
      if (!res.ok) { pendingImport = null; return showImportMessage(res.error || 'Could not read that sheet.', true); }
      renderImportPreview(res.preview);
    } catch (err) {
      pendingImport = null;
      showImportMessage('That file could not be read. Check that it is the marks sheet and that it is not open in another program, then choose it again.', true);
    }
  }

  function renderImportPreview(p) {
    const body = document.getElementById('ss-import-body');
    document.getElementById('btn-ss-import-cancel').textContent = 'Cancel';
    const code = p.course.code;
    const parts = [
      el('h4', `${p.course.name || 'Course'}${code ? ' (' + code + ')' : ''}`, 'margin:0 0 4px'),
      el('div', [p.course.section && 'Section ' + p.course.section, p.course.term, `${p.students} students`, `${p.columns.length} ${p.layout === 'questions' ? 'questions' : 'assessment columns'}`,
                 `${p.layout === 'questions' ? (p.join && p.join.paper ? p.join.paper.total : '?') : p.totalMax} marks in total`]
        .filter(Boolean).join(' · '), 'color:var(--text-secondary);font-size:13px'),
    ];

    if (!code) {
      const row = el('div', null, 'margin-top:10px');
      row.append(el('label', 'The sheet does not name the course. Course code: ', 'font-size:13px'));
      const input = document.createElement('input');
      input.type = 'text'; input.id = 'ss-import-code'; input.placeholder = 'e.g. ICE415'; input.style.cssText = 'width:140px';
      input.addEventListener('input', () => { document.getElementById('btn-ss-import-confirm').disabled = !input.value.trim(); });
      row.append(input);
      parts.push(row);
    } else {
      parts.push(el('div', p.existing
        ? `${code} already exists with ${p.existing.students} students. Importing replaces its assessment marks; students are matched by student ID, nobody is duplicated.`
        : `A new course ${code} will be created.`,
        'margin-top:10px;font-size:13px'));
    }

    let joinBlocked = false;
    if (p.layout === 'questions' && p.join) {
      joinBlocked = renderJoin(p.join, parts);
    } else {
      const table = el('table', null, 'width:100%;border-collapse:collapse;margin-top:12px;font-size:13px');
      const head = el('tr');
      ['Column', 'Max', 'CO', 'PO'].forEach(h => head.append(el('th', h, 'text-align:left;padding:4px 8px;border-bottom:1px solid var(--border)')));
      table.append(head);
      p.columns.forEach(c => {
        const tr = el('tr');
        [c.key, String(c.max), c.co.join(', ') || '–', c.po.join(', ') || '–'].forEach(t => tr.append(el('td', t, 'padding:3px 8px;border-bottom:1px solid var(--border-light)')));
        table.append(tr);
      });
      parts.push(table);
    }

    if (p.conflict) { parts.push(el('div', p.conflict, 'margin-top:10px;font-size:13px;font-weight:600;color:var(--danger)')); joinBlocked = true; }
    if (p.blanks) parts.push(el('div', `${p.blanks} blank cell${p.blanks === 1 ? '' : 's'} will be kept as "not graded" (not zero).`, 'margin-top:10px;font-size:13px;color:var(--text-secondary)'));
    if (p.warnings && p.warnings.length) {
      const w = el('div', null, 'margin-top:10px;font-size:13px;color:var(--warning)');
      w.append(el('strong', `${p.warnings.length} warning${p.warnings.length > 1 ? 's' : ''}:`));
      p.warnings.slice(0, 5).forEach(t => w.append(el('div', '• ' + t)));
      if (p.warnings.length > 5) w.append(el('div', `…and ${p.warnings.length - 5} more`));
      parts.push(w);
    }
    parts.push(el('div', 'Names and student IDs are encrypted when saved. This preview shows no student data.', 'margin-top:12px;font-size:12px;color:var(--text-secondary)'));

    body.replaceChildren(...parts);
    pendingImport.code = code;
    const confirm = document.getElementById('btn-ss-import-confirm');
    confirm.textContent = 'Import';
    confirm.classList.remove('hidden');
    confirm.disabled = !code || joinBlocked; // no code: the teacher types one; no paper: nothing to join yet
  }

  // Per-question sheet (hero flow): the analysed question paper gives max marks + Bloom's level; the teacher
  // confirms the CLO each question assesses. Returns true when the import cannot go ahead yet.
  function renderJoin(j, parts) {
    pendingImport.analysisId = j.paper ? j.paper.id : null;
    pendingImport.cloChoice = {};
    if (j.analyses.length > 1) {
      const row = el('div', null, 'margin-top:10px;font-size:13px');
      row.append(el('label', 'Question paper: '));
      const sel = document.createElement('select');
      sel.id = 'ss-import-paper';
      j.analyses.forEach(a => {
        const when = new Date(String(a.created_at).replace(' ', 'T') + 'Z');   // SQLite UTC → local time
        const o = el('option', `${a.title} (${a.item_count} items, ${isNaN(when) ? a.created_at : when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })})`);
        o.value = a.id;
        if (j.paper && a.id === j.paper.id) o.selected = true;
        sel.append(o);
      });
      sel.addEventListener('change', () => rerunDryRun(Number(sel.value)));
      row.append(sel);
      parts.push(row);
    }
    if (j.paper) {
      parts.push(el('div', `Using paper: ${j.paper.title} · ${j.paper.questions.length} questions · ${j.paper.total} marks`, 'margin-top:10px;font-size:13px;font-weight:600'));
      const table = el('table', null, 'width:100%;border-collapse:collapse;margin-top:8px;font-size:13px');
      const head = el('tr');
      ['Question', 'Max', "Bloom's", 'CLO assessed'].forEach(h => head.append(el('th', h, 'text-align:left;padding:4px 8px;border-bottom:1px solid var(--border)')));
      table.append(head);
      const cell = 'padding:3px 8px;border-bottom:1px solid var(--border-light);vertical-align:top';
      const sub = 'font-size:11px;color:var(--text-secondary);margin-top:2px';
      j.paper.questions.forEach(q => {
        const tr = el('tr');
        // JOIN-LABELS: the question as the paper numbers it ("S2-Q1" when a section restarts the numbering),
        // and its "Or" alternatives, each with its own level
        const alts = Array.isArray(q.alternatives) && q.alternatives.length > 1 ? q.alternatives : null;
        const altName = (a) => (a.ids && a.ids.length ? a.ids.join(' + ') : 'Option ' + a.option);
        const qCell = el('td', null, cell);
        qCell.className = 'ss-join-q';
        qCell.title = q.text;
        qCell.append(el('div', q.label || 'Q' + q.num));
        if (alts) {
          const names = alts.map(altName);
          qCell.append(el('div', 'Either ' + names.slice(0, -1).join(', ') + ' or ' + names[names.length - 1], sub));
        }
        const level = alts ? alts.map(a => a.bloom_level || '–').join(' or ') : (q.bloom_level || '–');
        tr.append(qCell, el('td', q.max_marks == null ? '?' : String(q.max_marks), cell), el('td', level, cell));
        const td = el('td', null, cell);
        const sel = document.createElement('select');
        sel.className = 'ss-import-clo';
        const codes = j.clos.length ? j.clos.map(c => c.code) : ['CLO1', 'CLO2', 'CLO3', 'CLO4', 'CLO5', 'CLO6'];
        codes.forEach(code => {
          const c = j.clos.find(x => x.code === code);
          const o = el('option', c ? `${code} (${c.bloom_level || '–'})` : code);
          o.value = code;
          if (code === q.suggested_clo) o.selected = true;
          sel.append(o);
        });
        pendingImport.cloChoice[q.num] = sel.value;
        // where this row's CLO came from: printed on the paper, or suggested (check it)
        const source = el('div', q.clo_source === 'printed' ? 'Printed on the paper' : 'Suggested, please check', sub);
        source.className = 'ss-join-source';
        source.dataset.source = q.clo_source === 'printed' ? 'printed' : 'suggested';
        sel.addEventListener('change', () => {
          pendingImport.cloChoice[q.num] = sel.value;
          source.textContent = 'Your choice';
          source.dataset.source = 'teacher';
        });
        td.append(sel, source);
        tr.append(td);
        table.append(tr);
      });
      parts.push(table);
      parts.push(el('div', 'A CLO printed on the paper next to a question is used as it is. Where the paper prints none, the CLO is suggested from the words the question shares with each CLO, then from its Bloom\'s level. Check each one before importing.', 'margin-top:6px;font-size:12px;color:var(--text-secondary)'));
      if (j.paper.unused.length) parts.push(el('div', `Not in this sheet: ${j.paper.unused.join(', ')} (ignored).`, 'margin-top:6px;font-size:12px;color:var(--text-secondary)'));
    }
    if (j.problems.length) {
      const w = el('div', null, 'margin-top:10px;font-size:13px;color:var(--danger)');
      j.problems.forEach(t => w.append(el('div', t)));
      parts.push(w);
    }
    return j.problems.length > 0;
  }

  async function rerunDryRun(analysisId) {
    if (!pendingImport) return;
    const res = await window.api.shadsync.importMarksSheet({ data: pendingImport.data, fileName: pendingImport.fileName, dryRun: true, analysisId });
    if (!res.ok) return showImportMessage(res.error || 'Could not read that sheet.', true);
    renderImportPreview(res.preview);
  }

  async function confirmImport() {
    if (!pendingImport) return;
    const confirm = document.getElementById('btn-ss-import-confirm');
    const codeInput = document.getElementById('ss-import-code');
    const courseCode = (codeInput ? codeInput.value : pendingImport.code || '').trim();
    if (!courseCode) return;
    confirm.disabled = true;
    confirm.textContent = 'Importing…';
    const res = await window.api.shadsync.importMarksSheet({ data: pendingImport.data, fileName: pendingImport.fileName, courseCode,
      analysisId: pendingImport.analysisId || undefined, cloChoice: pendingImport.cloChoice || undefined });
    confirm.textContent = 'Import';
    if (!res.ok) return showImportMessage(res.error || 'The import failed. Nothing was changed.', true);
    const r = res.result;
    pendingImport = null;
    showImportMessage(`Imported ${r.courseCode}: ${r.students.total} students (${r.students.created} new, ${r.students.matched} matched), ${r.columns} columns, ${r.marksWritten} marks.${r.blanks ? ' ' + r.blanks + ' blank cell' + (r.blanks === 1 ? '' : 's') + ' kept as not graded.' : ''}`, false);
    await loadCourses();
    const opt = [...courseSel.options].find(o => o.value.toUpperCase() === String(r.courseCode).toUpperCase());
    if (opt) courseSel.value = opt.value;
    if (courseSel.value) loadAttainment(courseSel.value);
  }

  window.ShadSyncModule = { init, renderDataForm,
    // for tests: the marks-sheet join table (tests/unit/join-labels.test.js)
    _testing: { renderJoin, setPending(p) { pendingImport = p; } } };
  return window.ShadSyncModule;
})();

// Auto-init 
document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => {
    if (item.dataset.view === 'shadsync') ShadSyncModule.init();
  });
});
