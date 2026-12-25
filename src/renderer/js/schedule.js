/**
 * schedule.js — Smart Schedule Manager UI
 * Timetable grid, add/edit/delete classes, lesson log
 */

'use strict';

const ScheduleModule = (() => {

  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let _schedule = [];
  let _editId    = null;
  let _wired     = false;

  // ── Init ────────────────────────────────────────────────────────────────────

  async function init() {
    await loadSchedule();
    renderTimetable();
    renderLessonLog();
    // SCH-DUP: init runs on every click of the Schedule tab; the button listeners must be added once
    // (each extra Save listener saved the class again).
    if (!_wired) {
      _wired = true;
      setupAddClass();
      setupLessonLog();
      setupRoutineImport();
    }
  }

  // ── Load ────────────────────────────────────────────────────────────────────

  async function loadSchedule() {
    const result = await window.api.schedule.get();
    _schedule = result.ok ? result.data : [];
  }

  // ── Timetable Render ────────────────────────────────────────────────────────

  function renderTimetable() {
    const grid   = document.getElementById('timetable-grid');
    const todayI = new Date().getDay();

    grid.innerHTML = DAYS.map((day, i) => {
      const classes = _schedule.filter(c => c.day_of_week === i);
      const isToday = i === todayI;
      return `
        <div class="timetable-day ${isToday ? 'today' : ''}">
          <div class="timetable-day-label">${day}${isToday ? ' ●' : ''}</div>
          ${classes.length
            ? classes.map(c => classCard(c)).join('')
            : `<div class="empty-day">—</div>`
          }
        </div>
      `;
    }).join('');

    // SWEEP-EMPTY: a week with no classes showed only a dash per day; say what to do next.
    let empty = document.getElementById('timetable-empty');
    if (!_schedule.length) {
      if (!empty) {
        empty = document.createElement('p');
        empty.id = 'timetable-empty';
        empty.className = 'text-dim';
        grid.insertAdjacentElement('beforebegin', empty);
      }
      empty.textContent = 'No classes yet. Press Add Class to add one, or Import routine to read your department\'s class routine.';
      empty.classList.remove('hidden');
    } else if (empty) {
      empty.classList.add('hidden');
    }

    // Click class card → open edit modal
    grid.querySelectorAll('.class-card').forEach(card => {
      card.addEventListener('click', () => openScheduleModal(card.dataset.id));
    });
  }

  // TIME-FMT: 12-hour by default (Settings → Time format); the database keeps HH:MM
  const fmtTime = (t) => (typeof window.fmTime === 'function' ? window.fmTime(t) : t);

  function classCard(c) {
    return `
      <div class="class-card" data-id="${c.id}">
        <div class="cc-code">${escHtml(c.course_code || '')}</div>
        <div class="cc-time">${escHtml(fmtTime(c.start_time))} – ${escHtml(fmtTime(c.end_time))}</div>
        ${c.room ? `<div class="cc-room">${escHtml(c.room)}</div>` : ''}
      </div>
    `;
  }

  // ── Add / Edit Modal ────────────────────────────────────────────────────────

  function setupAddClass() {
    document.getElementById('btn-add-class').addEventListener('click', () => openScheduleModal(null));
    document.getElementById('btn-schedule-cancel').addEventListener('click', closeScheduleModal);
    document.getElementById('btn-schedule-save').addEventListener('click', saveScheduleEntry);
    document.getElementById('btn-schedule-delete')?.addEventListener('click', deleteScheduleEntry);

    // Close modal on backdrop click
    document.getElementById('modal-schedule').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeScheduleModal();
    });
  }

  function openScheduleModal(id) {
    _editId = id ? Number(id) : null;
    const modal = document.getElementById('modal-schedule');
    const title = document.getElementById('modal-schedule-title');

    if (_editId) {
      const entry = _schedule.find(c => c.id === _editId);
      if (entry) {
        document.getElementById('sch-course-code').value = entry.course_code || '';
        document.getElementById('sch-course-name').value = entry.course_name || '';
        document.getElementById('sch-day').value         = entry.day_of_week;
        document.getElementById('sch-start').value       = entry.start_time;
        document.getElementById('sch-end').value         = entry.end_time;
        document.getElementById('sch-room').value        = entry.room || '';
        document.getElementById('sch-zoom').value        = entry.zoom_link || '';
      }
      title.textContent = 'Edit Class';
      document.getElementById('btn-schedule-delete')?.classList.remove('hidden');
    } else {
      ['sch-course-code','sch-course-name','sch-room','sch-zoom'].forEach(id =>
        document.getElementById(id).value = ''
      );
      document.getElementById('sch-day').value   = new Date().getDay();
      document.getElementById('sch-start').value = '08:00';
      document.getElementById('sch-end').value   = '09:30';
      title.textContent = 'Add Class';
      document.getElementById('btn-schedule-delete')?.classList.add('hidden');
    }

    modal.classList.remove('hidden');
  }

  function closeScheduleModal() {
    document.getElementById('modal-schedule').classList.add('hidden');
    _editId = null;
  }

  // BUG-SCH3: a class could be edited but never removed
  async function deleteScheduleEntry() {
    if (!_editId) return;
    const entry = _schedule.find(c => c.id === _editId);
    if (!confirm(`Delete ${entry?.course_code || 'this class'} from your timetable?`)) return;
    const res = await window.api.schedule.delete(_editId);
    if (res && res.ok === false) { alert('Could not delete: ' + (res.error || 'unknown error')); return; }
    closeScheduleModal();
    await loadSchedule();
    renderTimetable();
  }

  async function saveScheduleEntry() {
    const courseCode = document.getElementById('sch-course-code').value.trim();
    const courseName = document.getElementById('sch-course-name').value.trim();
    const startTime  = document.getElementById('sch-start').value;
    const endTime    = document.getElementById('sch-end').value;
    if (!courseCode || !startTime || !endTime) { alert('Please fill in the course code, start time and end time.'); return; }
    if (endTime <= startTime) { alert('The end time must be after the start time.'); return; }

    const entry = {
      id:          _editId || undefined,
      course_code: courseCode,
      course_name: courseName,
      day_of_week: Number(document.getElementById('sch-day').value),
      start_time:  startTime,
      end_time:    endTime,
      room:        document.getElementById('sch-room').value.trim(),
      zoom_link:   document.getElementById('sch-zoom').value.trim(),
    };

    // Capture _editId BEFORE closeScheduleModal() resets it to null
    const wasEditing = !!_editId;
    await window.api.schedule.save(entry);
    closeScheduleModal();
    await loadSchedule();
    renderTimetable();
    renderLessonLog();
    // Desktop notification — class saved
    if (window.api && window.api.notify) {
      const action = wasEditing ? 'updated' : 'added';
      window.api.notify.send('📅 Schedule Updated', `${courseCode} ${action} to your timetable`, true);
    }
  }

  // ── Lesson Log ───────────────────────────────────────────────────────────────

  async function renderLessonLog() {
    const list = document.getElementById('lesson-log-list');

    // Fetch all lessons across all courses
    const allLessons = [];
    // one fetch per course (a course with two weekly slots listed every entry twice)
    for (const courseId of [...new Set(_schedule.map(c => c.course_id).filter(Boolean))]) {
      const res = await window.api.lessonLog.get(courseId);
      if (res.ok && res.data.length) allLessons.push(...res.data);
    }

    if (!allLessons.length) {
      list.innerHTML = `<p style="color:var(--text-dim);font-size:13px">
        No lesson logs yet. Add a class first, then log lessons after each session.
      </p>`;
      return;
    }

    // Sort by date descending, show last 10
    allLessons.sort((a, b) => b.date.localeCompare(a.date));
    const recent = allLessons.slice(0, 10);

    list.innerHTML = recent.map(log => {
      const cls = _schedule.find(c => c.course_id === log.course_id);
      const label = cls ? cls.course_code : 'Unknown';
      return `
        <div class="lesson-log-item">
          <div class="ll-header">
            <span class="ll-course">${escHtml(label)}</span>
            <span class="ll-date">${escHtml(log.date)}</span>
          </div>
          ${log.topic_covered ? `<div class="ll-row"><span class="ll-key">Covered:</span> ${escHtml(log.topic_covered)}</div>` : ''}
          ${log.topic_next    ? `<div class="ll-row"><span class="ll-key">Next:</span> ${escHtml(log.topic_next)}</div>` : ''}
          ${log.notes         ? `<div class="ll-row ll-notes">${escHtml(log.notes)}</div>` : ''}
        </div>
      `;
    }).join('');
  }

  function setupLessonLog() {
    document.getElementById('btn-add-lesson').addEventListener('click', () => {
      // Populate course selector from loaded schedule
      const select = document.getElementById('lesson-course');
      const uniqueCourses = [];
      const seen = new Set();
      _schedule.forEach(cls => {
        if (cls.course_id && !seen.has(cls.course_id)) {
          seen.add(cls.course_id);
          uniqueCourses.push({ id: cls.course_id, code: cls.course_code || cls.course_id });
        }
      });
      select.innerHTML = uniqueCourses.length
        ? uniqueCourses.map(c => `<option value="${c.id}">${escHtml(c.code)}</option>`).join('')
        : '<option value="">No courses — add a class first</option>';

      document.getElementById('lesson-date').value = new Date().toLocaleDateString('en-CA'); // local YYYY-MM-DD (UTC date is yesterday before 6 AM in Dhaka)
      document.getElementById('modal-lesson').classList.remove('hidden');
    });
    document.getElementById('btn-lesson-cancel').addEventListener('click', () =>
      document.getElementById('modal-lesson').classList.add('hidden')
    );
    document.getElementById('btn-lesson-save').addEventListener('click', async () => {
      const courseId = document.getElementById('lesson-course').value;
      const entry = {
        course_id:     courseId ? Number(courseId) : null,
        date:          document.getElementById('lesson-date').value,
        topic_covered: document.getElementById('lesson-covered').value.trim(),
        topic_next:    document.getElementById('lesson-next').value.trim(),
        notes:         document.getElementById('lesson-notes').value.trim(),
      };
      if (!entry.date || !entry.topic_covered) return;
      await window.api.lessonLog.save(entry);
      document.getElementById('modal-lesson').classList.add('hidden');
      // Clear fields
      ['lesson-covered','lesson-next','lesson-notes'].forEach(id =>
        document.getElementById(id).value = ''
      );
      await renderLessonLog();
      // Desktop notification — lesson logged
      if (window.api && window.api.notify) {
        window.api.notify.send('📝 Lesson Logged', `Lesson log saved for ${entry.date}`, true);
      }
    });
    document.getElementById('modal-lesson').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) e.currentTarget.classList.add('hidden');
    });
  }

  // ── Import the department routine (ROUTINE-1, Shad 2026-12-11) ─────────────
  // Upload the semester routine (PDF / Excel / CSV), answer "what is your initial?", get the week.

  let _routine = null;   // last parsed routine from main: { title, total, initials, byInitial, source }
  const RT_DAY_ORDER = [6, 0, 1, 2, 3, 4, 5];   // the week here starts on Saturday
  const RT_DAY_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const rtEl = (id) => document.getElementById(id);
  const rememberInitial = (v) => { try { localStorage.setItem('fm.teacherInitial', v); } catch (_) {} };
  const recallInitial = () => { try { return localStorage.getItem('fm.teacherInitial') || ''; } catch (_) { return ''; } };
  const cleanInitial = (v) => String(v || '').replace(/[^a-z]/gi, '').toUpperCase();

  function setupRoutineImport() {
    const btn = rtEl('btn-import-routine');
    const input = rtEl('routine-file-input');
    if (!btn || !input) return;
    btn.addEventListener('click', () => input.click());
    input.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';   // choosing the same file again must re-run
      if (file) await readRoutineFile(file);
    });
    rtEl('btn-routine-cancel').addEventListener('click', closeRoutineModal);
    rtEl('modal-routine').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeRoutineModal(); });
    rtEl('btn-routine-next').addEventListener('click', () => showRoutinePreview(rtEl('rt-initial').value));
    rtEl('rt-initial').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); showRoutinePreview(e.target.value); } });
    rtEl('btn-routine-back').addEventListener('click', () => showRoutineStep('initial'));
    rtEl('btn-routine-apply').addEventListener('click', applyRoutine);
  }

  function showRoutineStep(step) {
    ['reading', 'initial', 'preview', 'error'].forEach(s => rtEl('rt-step-' + s).classList.toggle('hidden', s !== step));
    rtEl('btn-routine-next').classList.toggle('hidden', step !== 'initial');
    rtEl('btn-routine-apply').classList.toggle('hidden', step !== 'preview');
    rtEl('btn-routine-back').classList.toggle('hidden', step !== 'preview');
    rtEl('btn-routine-cancel').textContent = step === 'error' ? 'Close' : 'Cancel';
  }

  function closeRoutineModal() { rtEl('modal-routine').classList.add('hidden'); }

  function routineError(msg) { rtEl('rt-error').textContent = msg; showRoutineStep('error'); }

  async function readRoutineFile(file) {
    if (!/\.(pdf|xlsx|xlsm|xls|csv)$/i.test(file.name || '')) { alert('Please choose the routine as PDF, Excel (.xlsx) or CSV.'); return; }
    rtEl('modal-routine').classList.remove('hidden');
    rtEl('rt-title').textContent = '';
    rtEl('rt-file-name').textContent = file.name;
    showRoutineStep('reading');
    let res;
    try {
      const buffer = await file.arrayBuffer();
      res = await window.api.schedule.parseRoutine(buffer, file.name);
    } catch (e) { res = { ok: false, error: e.message }; }
    if (!res || !res.ok) return routineError((res && res.error) || 'Could not read the routine.');
    if (!res.initials || !res.initials.length) return routineError('I found the timetable grid but no teacher initials in it (cells like "ICE 2341 (403) DB").');
    _routine = res;
    rtEl('rt-title').textContent = res.title || '';
    rtEl('rt-found').textContent = `${res.total} classes for ${res.initials.length} teachers found.`;
    rtEl('rt-initial-hint').textContent = '';
    const chips = rtEl('rt-initials');
    chips.innerHTML = res.initials.map(i =>
      `<button type="button" class="rt-chip" data-initial="${escHtml(i.initial)}">${escHtml(i.initial)}<span>${i.count}</span></button>`).join('');
    chips.querySelectorAll('.rt-chip').forEach(ch => ch.addEventListener('click', () => {
      rtEl('rt-initial').value = ch.dataset.initial;
      showRoutinePreview(ch.dataset.initial);
    }));
    const inp = rtEl('rt-initial');
    inp.value = recallInitial();
    showRoutineStep('initial');
    setTimeout(() => { inp.focus(); inp.select(); }, 50);
  }

  function showRoutinePreview(initialRaw) {
    if (!_routine) return;
    const initial = cleanInitial(initialRaw);
    const hint = rtEl('rt-initial-hint');
    if (!initial) { hint.textContent = 'Type your initial, for example DB, or click it in the list.'; rtEl('rt-initial').focus(); return; }
    const mine = _routine.byInitial[initial] || [];
    if (!mine.length) {
      const near = _routine.initials.map(i => i.initial).filter(i => i[0] === initial[0]).slice(0, 6);
      hint.textContent = `No classes for "${initial}" in this routine.` + (near.length ? ` Did you mean ${near.join(', ')}?` : ' Click your initial in the list.');
      return;
    }
    hint.textContent = '';
    rememberInitial(initial);
    rtEl('rt-preview-title').textContent = `${initial}: ${mine.length} class${mine.length === 1 ? '' : 'es'} a week`;
    rtEl('rt-list').classList.toggle('rt-list-12h', (typeof window.fmTimeFormat === 'function' ? window.fmTimeFormat() : '12') === '12');
    const list = rtEl('rt-list');
    list.innerHTML = RT_DAY_ORDER.map(d => {
      const rows = mine.filter(c => c.day_of_week === d);
      if (!rows.length) return '';
      return `<div class="rt-day">${RT_DAY_FULL[d]}</div>` + rows.map(c => {
        const meta = [c.room ? 'Room ' + c.room : '', c.batch || '', c.kind && c.kind !== 'class' ? c.kind : ''].filter(Boolean).join(' · ');
        return `<label class="rt-row"><input type="checkbox" data-idx="${mine.indexOf(c)}" checked />
          <span class="rt-time">${escHtml(fmtTime(c.start_time))}–${escHtml(fmtTime(c.end_time))}</span>
          <span class="rt-code">${escHtml(c.course_code)}</span>
          <span class="rt-meta">${escHtml(meta)}</span></label>`;
      }).join('');
    }).join('');
    const existing = _schedule.length;
    rtEl('rt-replace-row').classList.toggle('hidden', !existing);
    rtEl('rt-replace').checked = existing > 0;
    rtEl('rt-replace-label').textContent = `Remove the ${existing} class${existing === 1 ? '' : 'es'} already in my timetable first`;
    const applyBtn = rtEl('btn-routine-apply');
    const refresh = () => {
      const n = list.querySelectorAll('input[type=checkbox]:checked').length;
      applyBtn.textContent = `Add ${n} class${n === 1 ? '' : 'es'} to my timetable`;
      applyBtn.disabled = n === 0;
    };
    list.querySelectorAll('input[type=checkbox]').forEach(cb => cb.addEventListener('change', refresh));
    refresh();
    showRoutineStep('preview');
  }

  async function applyRoutine() {
    if (!_routine) return;
    const initial = cleanInitial(rtEl('rt-initial').value) || recallInitial();
    const mine = _routine.byInitial[initial] || [];
    const picked = [...document.querySelectorAll('#rt-list input[type=checkbox]:checked')].map(cb => mine[Number(cb.dataset.idx)]).filter(Boolean);
    if (!picked.length) return;
    const replace = !rtEl('rt-replace-row').classList.contains('hidden') && rtEl('rt-replace').checked;
    const btn = rtEl('btn-routine-apply');
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Adding…';
    let res;
    try { res = await window.api.schedule.applyRoutine(picked, replace); } catch (e) { res = { ok: false, error: e.message }; }
    btn.disabled = false; btn.textContent = label;
    if (!res || !res.ok) { alert('Could not add the classes: ' + ((res && res.error) || 'unknown error')); return; }
    closeRoutineModal();
    await loadSchedule(); renderTimetable(); renderLessonLog();
    const msg = `${res.added} class${res.added === 1 ? '' : 'es'} added for ${initial}` + (res.skipped ? ` (${res.skipped} already there)` : '');
    if (typeof diuToast === 'function') diuToast(msg, 'success', 4000);
    if (window.api && window.api.notify) window.api.notify.send('📅 Routine imported', msg, true);
  }

  function escHtml(str) {
    return String(str)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // DASH-3: chat adds/deletes classes and logs lessons; redraw when that happens
  async function reload() { await loadSchedule(); renderTimetable(); renderLessonLog(); }

  return { init, reload };
})();

// Auto-init when Schedule view is activated
document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => {
    if (item.dataset.view === 'schedule') ScheduleModule.init();
  });
});
