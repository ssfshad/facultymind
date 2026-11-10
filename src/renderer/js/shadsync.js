/**
 * shadsync.js — ShadSync Module Renderer Logic
 */

'use strict';

const ShadSyncModule = (() => {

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
        alert("Bug detected when clicking Manage Data: " + err.message);
      }
    });
    document.getElementById('btn-ss-cancel')?.addEventListener('click', () => {
      document.getElementById('modal-shadsync-data').classList.add('hidden');
    });
    document.getElementById('ss-data-type')?.addEventListener('change', renderDataForm);
    document.getElementById('btn-ss-save')?.addEventListener('click', handleDataSave);
    
    // BAETE Export
    document.getElementById('btn-shadsync-report')?.addEventListener('click', exportBaete);
  }

  async function loadCourses() {
    // We can piggy-back off the schedule system or do a blank check for schedule:get for unique courses
    const res = await window.api.schedule.get();
    if(res.ok) {
       const uniqueCourses = [];
       const seen = new Set();
       res.data.forEach(cls => {
         if (cls.course_id && !seen.has(cls.course_id)) {
           seen.add(cls.course_id);
           uniqueCourses.push({ id: (cls.course_code || '').toUpperCase() });
         }
       });
       courseSel.innerHTML = uniqueCourses.length 
         ? uniqueCourses.map(c => `<option value="${c.id}">${c.id}</option>`).join('')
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
      document.getElementById('shadsync-clo-list').innerHTML = `<div style="color:var(--danger)">Error: ${res.error}</div>`;
      return;
    }

    renderAttainment(res.data);
  }

  function renderAttainment(data) {
    // CLO list with animated progress bars
    const cloHtml = Object.entries(data.clo).map(([code, clo], idx) => {
      const isRed = clo.below_threshold;
      const isAmber = !isRed && (clo.avg < 65);
      let colorClass = 'success';
      if(isRed) colorClass = 'danger';
      else if(isAmber) colorClass = 'warning';
      
      const badge = isRed ? `<span style="background:var(--danger);color:#fff;padding:2px 6px;border-radius:10px;font-size:10px;margin-left:8px">BELOW THRESHOLD</span>` : '';
      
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
    document.getElementById('shadsync-clo-list').innerHTML = cloHtml;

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
    const atRiskHtml = Object.entries(data.clo).map(([code, clo]) => {
       if(!clo.below_threshold) return '';
       const topFail = clo.students_below.slice(0, 5).map(s => `${s.name} (${s.pct}%)`).join(', ');
       return `
         <div class="at-risk-row">
            <strong>${code} (${clo.avg}%)</strong> — ${clo.below_count} students critically below threshold.
            <span class="at-risk-detail">${topFail}</span>
         </div>
       `;
    }).filter(x => x).join('') || '<div class="at-risk-empty"><span class="at-risk-check">✓</span> No CLOs broadly failing standard thresholds.</div>';
    
    document.getElementById('shadsync-at-risk').innerHTML = atRiskHtml;
  }

  // ── Data Manager Forms ──────────────────────────────────────────

  function renderDataForm() {
    try {
      const type = document.getElementById('ss-data-type').value;
      const container = document.getElementById('ss-form-container');
      const courseId = courseSel.value || 'ICE301'; // Fallback to current course
    
    let html = '';
    if (type === 'student') html = `
      <div class="form-row"><label>Course ID</label><input type="text" id="ss-cid" value="${courseId}" /></div>
      <div class="form-row"><label>Student ID</label><input type="text" id="ss-s-id" placeholder="e.g. S001" /></div>
      <div class="form-row"><label>Student Name</label><input type="text" id="ss-s-name" placeholder="John Doe" /></div>
      <div class="form-row"><label>Enrollment No</label><input type="text" id="ss-s-en" placeholder="e.g. E001" /></div>
    `;
    else if (type === 'marks') html = `
      <div class="form-row"><label>Course ID</label><input type="text" id="ss-cid" value="${courseId}" /></div>
      <div class="form-row"><label>Student ID (e.g. 1)</label><input type="number" id="ss-m-id" /></div>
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
      <div class="form-row"><label>Course ID</label><input type="text" id="ss-cid" value="${courseId}" /></div>
      <div class="form-row"><label>Student ID (e.g. 1)</label><input type="number" id="ss-a-id" /></div>
      <div class="form-row"><label>Date (YYYY-MM-DD)</label><input type="text" id="ss-a-dt" value="${new Date().toISOString().split('T')[0]}" /></div>
      <div class="form-row"><label>Present</label><select id="ss-a-p"><option value="1">Yes</option><option value="0">No</option></select></div>
    `;
    else if (type === 'clo') html = `
      <div class="form-row"><label>Course ID</label><input type="text" id="ss-cid" value="${courseId}" /></div>
      <div class="form-row"><label>CLO Code</label><input type="text" id="ss-c-code" placeholder="CLO1" /></div>
      <div class="form-row"><label>Description</label><textarea id="ss-c-desc" rows="2"></textarea></div>
      <div class="form-row"><label>Bloom's Level</label><select id="ss-c-bl">
        <option value="Remember">Remember</option><option value="Understand">Understand</option>
        <option value="Apply">Apply</option><option value="Analyze">Analyze</option>
        <option value="Evaluate">Evaluate</option><option value="Create">Create</option>
      </select></div>
    `;
    else if (type === 'co') html = `
      <div class="form-row"><label>Course ID</label><input type="text" id="ss-cid" value="${courseId}" /></div>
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
      alert("Error generating form: " + e.message);
    }
  }

  async function handleDataSave() {
    const type = document.getElementById('ss-data-type').value;
    const btn = document.getElementById('btn-ss-save');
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

      if(!res.ok) alert('Error saving data: ' + res.error);
      else {
         document.getElementById('modal-shadsync-data').classList.add('hidden');
         if(courseSel.value) loadAttainment(courseSel.value);
      }
    } catch(e) {
      alert('Error: ' + e.message);
    }
    
    btn.textContent = 'Save Record';
    btn.disabled = false;
  }

  // ── BAETE PDF Export ──────────────────────────────────────────

  async function exportBaete() {
    const btn = document.getElementById('btn-shadsync-report');
    btn.textContent = 'Exporting...';
    btn.disabled = true;
    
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

    const res = await window.api.shadsync.exportPdf(fullHtml);
    btn.textContent = 'Export BAETE Report';
    btn.disabled = false;
    
    if(res.ok) alert('✅ Exported successfully to: ' + res.path);
    else alert('Error exporting PDF: ' + res.error);
  }

  window.ShadSyncModule = { init, renderDataForm };
  return window.ShadSyncModule;
})();

// Auto-init 
document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => {
    if (item.dataset.view === 'shadsync') ShadSyncModule.init();
  });
});
