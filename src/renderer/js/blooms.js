/**
 * blooms.js — Bloom's Engine Module Renderer Logic
 * Supports two modes:
 *   1. Lesson Plan Generator — upload PDF/DOCX → generate structured lesson plan
 *   2. CLO Mapper — paste CLOs or upload document → map each CLO to Bloom's level
 */

'use strict';

const BloomsModule = (() => {

  // Messages use the app's toast (diu-portal.js), never a blocking alert box.
  const toast = (msg, type = '', ms = 4000) => (typeof diuToast === 'function' ? diuToast(msg, type, ms) : console.warn(msg));
  // UI-DARK pass 2: the design layer's line icons (js/icons.js) instead of emoji in labels this file writes
  // RENDERER-3: a label makes the icon carry meaning (role="img"); without one it is decorative
  const I = (name, label) => (typeof window.fmIcon === 'function' ? window.fmIcon(name, label) : '');

  // ── Shared elements ──────────────────────────────────────────────────────
  const uploadArea = document.getElementById('blooms-upload-area');
  const fileInput  = document.getElementById('blooms-file-input');
  const loading    = document.getElementById('blooms-loading');
  const resultArea = document.getElementById('blooms-result');
  const topicTitle = document.getElementById('blooms-topic-title');
  const duration   = document.getElementById('blooms-duration');
  const summary    = document.getElementById('blooms-clo-summary');
  const planList   = document.getElementById('blooms-lesson-plan');

  // ── Mode state ───────────────────────────────────────────────────────────
  let currentMode = 'lesson-plan'; // 'lesson-plan' | 'clo-mapper'

  // S11 (audit, 25 Dec): init() runs on every visit to the Bloom's tab, and the listeners stacked: after
  // two visits one Analyze click sent two requests and one file pick ran two analyses. They are wired once,
  // after the tabs exist (some bind to elements injectModeToggle creates); the lists refresh on every visit.
  let wired = false;

  function init() {
    if (fileInput) fileInput.setAttribute('accept', '.pdf,.docx');
    injectModeToggle();
    if (!wired && document.getElementById('blooms-mode-toggle')) {
      wired = true;
      setupUploadHandlers();
      setupCloMapperHandlers();
      setupSavedAnalysesHandlers();
      setupOcrProgressListener();
      setupKbHandlers();
      setupSyllabusHandlers();
    }
    loadSavedAnalyses();
    loadKbStats();
    loadKbRecords();
  }

  // ── Mode toggle UI ───────────────────────────────────────────────────────

  function injectModeToggle() {
    // Only inject once
    if (document.getElementById('blooms-mode-toggle')) return;

    const container = uploadArea ? uploadArea.parentElement : null;
    if (!container) return;

    const toggleHtml = `
      <div id="blooms-mode-toggle" class="fm-tab-bar">
        <button id="btn-mode-lesson" class="fm-tab active">${I('file-text')}Lesson Plan</button>
        <button id="btn-mode-clo"    class="fm-tab">${I('target')}CLO Mapper</button>
        <button id="btn-mode-kb"     class="fm-tab">${I('book')}Knowledge Base</button>
        <button id="btn-mode-syllabus" class="fm-tab">${I('clipboard-check')}Syllabus Doctor</button>
      </div>

      <!-- CLO Mapper section (hidden by default) -->
      <div id="blooms-clo-section" class="hidden">
        <div style="margin-bottom:12px;">
          <label class="blooms-field-label" for="blooms-clo-course">Course code</label>
          <input id="blooms-clo-course" type="text" placeholder="e.g. ICE301"
            style="width:100%; margin-top:4px; padding:8px 12px; border-radius:6px;
                   border:1px solid var(--border); background:var(--bg-input);
                   color:var(--text); font-size:13px; box-sizing:border-box;" />
        </div>
        <div style="margin-bottom:12px;">
          <label class="blooms-field-label" for="blooms-clo-textarea">Question paper or CLO text</label>
          <textarea id="blooms-clo-textarea" rows="6"
            placeholder="Paste your CLOs here, or upload a document above...&#10;&#10;Example:&#10;CLO1: Students will be able to recall fundamental networking concepts.&#10;CLO2: Students will be able to design a secure network topology."
            style="width:100%; margin-top:4px; padding:10px 12px; border-radius:6px;
                   border:1px solid var(--border); background:var(--bg-input);
                   color:var(--text); font-size:13px; resize:vertical; box-sizing:border-box;
                   font-family:inherit;"></textarea>
        </div>
        <button id="btn-analyze-clos"
          style="width:100%; padding:10px; border-radius:8px; border:none;
                 background:var(--text-active); color:#fff; font-size:14px;
                 font-weight:600; cursor:pointer;">
          ${I('search')}Analyze CLOs
        </button>
        <div id="blooms-clo-result" class="hidden" style="margin-top:20px;"></div>
        <div id="blooms-saved-analyses" style="margin-top:20px;"></div>
      </div>

      <!-- Knowledge Base section (hidden by default) -->
      <div id="blooms-kb-section" class="hidden">
        <div id="kb-stats-bar" style="display:flex; gap:12px; margin-bottom:16px; padding:12px 16px;
             background:var(--bg-input); border-radius:8px; font-size:13px; color:var(--text-dim);">
          <span id="kb-stat-total">0 records</span>
          <span>·</span>
          <span id="kb-stat-verified">0 verified</span>
          <span>·</span>
          <span id="kb-stat-courses">0 courses</span>
        </div>

        <!-- Import section -->
        <div id="kb-import-section" style="background:var(--bg-card); border:1px solid var(--border); border-radius:8px; padding:16px;">
          <h4 style="margin:0 0 12px 0; font-size:14px;">Import Exam Questions</h4>
          <input type="text" id="kb-course-input" placeholder="Course code (e.g. EEE1245)"
            style="width:100%; padding:8px 12px; border-radius:6px; border:1px solid var(--border);
                   background:var(--bg-input); color:var(--text); font-size:13px;
                   box-sizing:border-box; margin-bottom:10px;" />
          <div style="text-align:center; padding: 20px 0;">
            <button id="btn-kb-select" class="btn-secondary" data-action="pick-file" data-arg="kb-file-input">${I('upload')}Select question paper (PDF, DOCX or images)</button>
            <p style="margin-top:12px; font-size:12px; color:var(--text-dim);">Or drag and drop anywhere on screen</p>
            <input type="file" id="kb-file-input" accept=".pdf,.docx,.png,.jpg,.jpeg,.webp" multiple
              style="display:none" />
          </div>
          <div style="display:flex; gap:8px; margin-bottom:10px;">
            <button id="btn-kb-import" class="btn-primary" style="flex:1;">${I('search')}Parse and import selected</button>
            <button id="btn-kb-scan-folder" class="btn-ghost" style="flex:1;">${I('folder')}Scan folder</button>
          </div>
          <p style="font-size:12px; color:var(--text-dim); margin:0 0 10px 0;">
            ${I('bulb')}<strong>Scan folder:</strong> put your question papers (PDF, DOCX or images) in one folder, press Scan folder, and FacultyMind reads them all at once.
          </p>          <div id="kb-import-progress" class="hidden"
            style="margin-top:10px; font-size:13px; color:var(--text-dim);"></div>
        </div>

        <!-- Review section (shown after import) -->
        <div id="kb-review-section" class="hidden" style="margin-top:20px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
            <h4 style="margin:0; font-size:14px;">Review Parsed Questions</h4>
            <button id="btn-kb-accept-all" class="btn-primary small">${I('check')}Accept all</button>
          </div>
          <div id="kb-review-list"></div>
          <button id="btn-kb-save-accepted" class="btn-primary"
            style="width:100%; margin-top:12px;">${I('save')}Save accepted to knowledge base</button>
        </div>

        <!-- Existing knowledge base -->
        <div id="kb-existing-section" style="margin-top:24px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; flex-wrap:wrap; gap:8px;">
            <h4 style="margin:0; font-size:14px;">Knowledge Base</h4>
            <div style="display:flex; gap:8px; align-items:center;">
              <button id="btn-kb-verify-all" class="btn-primary small">${I('check')}Verify all</button>
              <button id="btn-kb-delete-all" class="btn-ghost small" style="color:var(--danger);">${I('trash')}Clear all</button>
              <select id="kb-filter-course"
                style="padding:4px 8px; border-radius:4px; border:1px solid var(--border);
                       background:var(--bg-input); color:var(--text); font-size:12px;">
                <option value="">All courses</option>
              </select>
            </div>
          </div>
          <div id="kb-records-list"></div>
        </div>

      </div>

      <!-- Syllabus Mapper section (hidden by default) -->
      <div id="blooms-syllabus-section" class="hidden">
        <p style="font-size:13px; color:var(--text-dim); margin:0 0 12px 0;">
          Upload your <strong>Course Profile</strong> document (DOCX or PDF). The engine extracts your Course Outcomes and weekly topics, then flags any alignment gaps automatically.
        </p>
        <div style="text-align:center; padding: 20px 0; margin-bottom:10px;">
          <button class="btn-secondary" data-action="pick-file" data-arg="syllabus-file-input">${I('upload')}Select course profile (DOCX or PDF)</button>
          <p style="margin-top:12px; font-size:12px; color:var(--text-dim);">Or drag and drop anywhere on screen</p>
          <input type="file" id="syllabus-file-input" accept=".pdf,.docx" style="display:none" />
        </div>
        <div style="text-align:center; margin-bottom:10px;">
          <button id="btn-syllabus-manual-toggle" class="btn-ghost small" style="font-size:12px;">
            ${I('pencil')}Or paste CO and weekly text manually
          </button>
        </div>
        <div id="syllabus-manual-section" class="hidden" style="margin-bottom:12px;">
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
            <div>
              <label class="blooms-field-label" for="syllabus-cos-input">Course outcomes</label>
              <textarea id="syllabus-cos-input" rows="6" placeholder="CO1: Demonstrate the ability to...
CO2: Apply circuit analysis techniques to...
CO3: Design and analyze AC/DC circuits..."
                style="width:100%; margin-top:4px; padding:8px 12px; border-radius:6px;
                       border:1px solid var(--border); background:var(--bg-input);
                       color:var(--text); font-size:12px; resize:vertical;
                       box-sizing:border-box; font-family:inherit;"></textarea>
            </div>
            <div>
              <label class="blooms-field-label" for="syllabus-weeks-input">Weekly topics (one per line)</label>
              <textarea id="syllabus-weeks-input" rows="6" placeholder="Week 1: Introduction to circuits, Ohm's law
Week 2: Nodal analysis, mesh analysis
Week 3: Thevenin's theorem, Norton's theorem
..."
                style="width:100%; margin-top:4px; padding:8px 12px; border-radius:6px;
                       border:1px solid var(--border); background:var(--bg-input);
                       color:var(--text); font-size:12px; resize:vertical;
                       box-sizing:border-box; font-family:inherit;"></textarea>
            </div>
          </div>
          <button id="btn-syllabus-analyze-manual" class="btn-primary"
            style="width:100%; margin-top:10px; padding:8px;">
            ${I('search')}Analyze manual input
          </button>
        </div>
        <div id="syllabus-progress" class="hidden"
          style="padding:10px 14px; background:var(--bg-input); border-radius:8px;
                 font-size:13px; color:var(--text-dim); border-left:3px solid var(--text-active);
                 margin-bottom:12px;"></div>
        <div id="syllabus-result" class="hidden"></div>
      </div>`;

    uploadArea.insertAdjacentHTML('beforebegin', toggleHtml);

    // Wire mode buttons
    document.getElementById('btn-mode-lesson').addEventListener('click', () => switchMode('lesson-plan'));
    document.getElementById('btn-mode-clo').addEventListener('click', () => switchMode('clo-mapper'));
    document.getElementById('btn-mode-kb').addEventListener('click', () => switchMode('kb'));
    document.getElementById('btn-mode-syllabus').addEventListener('click', () => switchMode('syllabus'));
  }

  function switchMode(mode) {
    currentMode = mode;
    const lessonBtn      = document.getElementById('btn-mode-lesson');
    const cloBtn         = document.getElementById('btn-mode-clo');
    const kbBtn          = document.getElementById('btn-mode-kb');
    const syllabusBtn    = document.getElementById('btn-mode-syllabus');
    const cloSection     = document.getElementById('blooms-clo-section');
    const kbSection      = document.getElementById('blooms-kb-section');
    const syllabusSection = document.getElementById('blooms-syllabus-section');

    // Reset all tab buttons
    [lessonBtn, cloBtn, kbBtn, syllabusBtn].forEach(btn => {
      if (btn) btn.classList.remove('active');
    });

    if (mode === 'lesson-plan') {
      if (lessonBtn)      lessonBtn.classList.add('active');
      if (uploadArea)     uploadArea.classList.remove('hidden');
      if (cloSection)     cloSection.classList.add('hidden');
      if (kbSection)      kbSection.classList.add('hidden');
      if (syllabusSection) syllabusSection.classList.add('hidden');
    } else if (mode === 'clo-mapper') {
      if (cloBtn)         cloBtn.classList.add('active');
      if (uploadArea)     uploadArea.classList.remove('hidden');
      if (cloSection)     cloSection.classList.remove('hidden');
      if (kbSection)      kbSection.classList.add('hidden');
      if (syllabusSection) syllabusSection.classList.add('hidden');
      if (resultArea)     resultArea.classList.add('hidden');
    } else if (mode === 'kb') {
      if (kbBtn)          kbBtn.classList.add('active');
      if (uploadArea)     uploadArea.classList.add('hidden');
      if (cloSection)     cloSection.classList.add('hidden');
      if (kbSection)      kbSection.classList.remove('hidden');
      if (syllabusSection) syllabusSection.classList.add('hidden');
      if (resultArea)     resultArea.classList.add('hidden');
      loadKbStats();
      loadKbRecords();
    } else if (mode === 'syllabus') {
      if (syllabusBtn)    syllabusBtn.classList.add('active');
      if (uploadArea)     uploadArea.classList.add('hidden');
      if (cloSection)     cloSection.classList.add('hidden');
      if (kbSection)      kbSection.classList.add('hidden');
      if (syllabusSection) syllabusSection.classList.remove('hidden');
      if (resultArea)     resultArea.classList.add('hidden');
    }
  }
  // ── File type helper ─────────────────────────────────────────────────────

  function getMimeType(file) {
    if (file.name.endsWith('.pdf'))  return 'application/pdf';
    if (file.name.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (file.name.endsWith('.png'))  return 'image/png';
    if (file.name.endsWith('.jpg') || file.name.endsWith('.jpeg')) return 'image/jpeg';
    if (file.name.endsWith('.webp')) return 'image/webp';
    if (file.name.endsWith('.bmp'))  return 'image/bmp';
    if (file.name.endsWith('.tiff') || file.name.endsWith('.tif')) return 'image/tiff';
    return file.type || 'application/octet-stream';
  }

  // ── Upload handlers ──────────────────────────────────────────────────────

  function setupUploadHandlers() {
    if (!uploadArea || !fileInput) return;

    uploadArea.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        const file = e.target.files[0];
        e.target.value = ''; // choosing the same file again must re-run the analysis
        handleFile(file);
      }
    });
  }

  async function handleFile(file) {
    const mimeType = getMimeType(file);
    const supported = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/bmp', 'image/tiff'];

    if (!supported.includes(mimeType)) {
      toast('Please upload a PDF, DOCX, or image file (PNG, JPG, WEBP, BMP).');
      return;
    }

    const buffer = await file.arrayBuffer();

    if (currentMode === 'clo-mapper') {
      // In CLO mapper mode: extract text via IPC and populate the textarea
      const cloSection = document.getElementById('blooms-clo-section');
      if (cloSection) cloSection.classList.remove('hidden');

      const textarea = document.getElementById('blooms-clo-textarea');
      if (textarea) textarea.value = 'Extracting text from document…';

      try {
        // Use mapCLOs with buffer to extract + analyze in one shot
        const courseCode = ((document.getElementById('blooms-clo-course') || {}).value || '').trim(); // blank: main takes it from the file name
        await runCloAnalysis(null, buffer, mimeType, courseCode, file.name);
        // the status text must not stay behind: "Analyze CLOs" would analyse it
        if (textarea && /^Extracting text from document/.test(textarea.value)) textarea.value = '';
      } catch (e) {
        if (textarea) textarea.value = '';
        toast('Failed to process document: ' + e.message, 'error', 6000);
      }
      return;
    }

    // Lesson plan mode
    uploadArea.classList.add('hidden');
    resultArea.classList.add('hidden');
    loading.classList.remove('hidden');

    try {
      const res = await window.api.blooms.generate(buffer, 'ICE301', mimeType);
      if (!res.ok) throw new Error(res.error);
      renderPlan(res.plan);
      // Desktop notification — lesson plan ready
      if (window.api && window.api.notify) {
        window.api.notify.send('Lesson plan ready', "Bloom's analysis is done. Your lesson plan is ready to review.", true);
      }
    } catch (e) {
      toast('Error generating lesson plan: ' + e.message, 'error', 6000);
      uploadArea.classList.remove('hidden');
    } finally {
      // Reset loading text back to default in case OCR updated it
      const loadingText = document.getElementById('blooms-loading-text');
      if (loadingText) loadingText.textContent = 'AI Thinking...';
      loading.classList.add('hidden');
    }
  }

  // ── CLO Mapper handlers ──────────────────────────────────────────────────

  function setupCloMapperHandlers() {
    // Button wired after DOM injection — use event delegation on document
    document.addEventListener('click', async (e) => {
      if (e.target && e.target.id === 'btn-analyze-clos') {
        const courseCode = ((document.getElementById('blooms-clo-course') || {}).value || '').trim();
        const cloText    = (document.getElementById('blooms-clo-textarea') || {}).value || '';
        await runCloAnalysis(cloText, null, null, courseCode);
      }
    });
  }

  async function runCloAnalysis(text, buffer, mimeType, courseCode, fileName) {
    const resultDiv  = document.getElementById('blooms-clo-result');
    const analyzeBtn = document.getElementById('btn-analyze-clos');
    const progressEl = document.getElementById('kb-import-progress') || (() => {
      // Create a progress element inside the CLO section if it doesn't exist
      const el = document.createElement('div');
      el.id = 'clo-analysis-progress';
      el.style.cssText = 'margin-top:10px; font-size:13px; color:var(--text-dim); padding:8px 12px; background:var(--bg-input); border-radius:6px;';
      const cloSection = document.getElementById('blooms-clo-section');
      if (cloSection) cloSection.insertBefore(el, document.getElementById('blooms-clo-result'));
      return el;
    })();

    // Use a dedicated progress div inside the CLO section
    let cloProgressEl = document.getElementById('clo-analysis-progress');
    if (!cloProgressEl) {
      cloProgressEl = document.createElement('div');
      cloProgressEl.id = 'clo-analysis-progress';
      cloProgressEl.style.cssText = 'margin-top:10px; font-size:13px; color:var(--text-dim); padding:10px 14px; background:var(--bg-input); border-radius:8px; border-left:3px solid var(--text-active);';
      const cloSection = document.getElementById('blooms-clo-section');
      const resultDiv2 = document.getElementById('blooms-clo-result');
      if (cloSection && resultDiv2) cloSection.insertBefore(cloProgressEl, resultDiv2);
    }

    // RENDERER-3: one line icon per state (clock while working, check when a step is done, alert on an
    // error). The step labels below carry no emoji, so "Analysis complete" no longer shows two signs.
    const setProgress = (msg, icon = 'clock') => {
      if (cloProgressEl) {
        cloProgressEl.style.display = '';
        cloProgressEl.innerHTML = `${icon ? I(icon, icon === 'alert' ? 'Error' : '') : ''}${msg}`;
      }
    };

    if (!text && !buffer) {
      toast('Please paste CLO text or upload a document first.');
      return;
    }

    if (analyzeBtn) { analyzeBtn.disabled = true; analyzeBtn.textContent = 'Analyzing…'; }
    if (resultDiv)  resultDiv.classList.add('hidden');
    setProgress('Starting analysis…');

    // Listen for step-by-step progress from the engine
    const stepLabels = {
      ocr:        'Extracting text from the document…',
      ocr_done:   'Text extracted',
      kb:         'Searching the knowledge base for similar examples…',
      kb_done:    null, // use detail directly
      pass1:      'Pass 1: mapping CLOs to Bloom\'s levels…',
      pass1_done: null,
      pass2:      'Pass 2: expert review, checking for errors…',
      pass2_done: null,
      pass3:      'Pass 3: applying corrections…',
      pass3_done: null,
      done:       'Analysis complete',
    };

    let progressListener = null;
    if (window.api && window.api.blooms && window.api.blooms.onCloProgress) {
      progressListener = window.api.blooms.onCloProgress((data) => {
        const label = stepLabels[data.step];
        const msg = label !== null ? (label || data.detail) : data.detail;
        const finished = data.step === 'done' || String(data.step).endsWith('_done');
        if (msg) setProgress(escapeHtml(msg), finished ? 'check' : 'clock');
      });
    }

    try {
      const res = await window.api.blooms.mapCLOs(text || '', buffer, mimeType, courseCode, fileName || null);
      if (!res.ok) throw new Error(res.error);
      renderCloMappingResult(res.result, resultDiv, res.analysisId || null);
      loadSavedAnalyses();
      if (cloProgressEl) cloProgressEl.style.display = 'none';
      // Desktop notification — CLO mapping complete
      if (window.api && window.api.notify) {
        window.api.notify.send(
          'CLO mapping done',
          `Analysis for ${courseCode || 'your course'} is ready to review`,
          true
        );
      }
    } catch (e) {
      setProgress(escapeHtml(e.message), 'alert');
      toast('CLO analysis failed: ' + e.message, 'error', 6000);
    } finally {
      if (analyzeBtn) { analyzeBtn.disabled = false; analyzeBtn.innerHTML = I('search') + 'Analyze CLOs'; }
    }
  }

  // ── CLO mapping result renderer ──────────────────────────────────────────

  // Per-render edit state: { [clo_code]: { bloom_level, suggested_verbs[] } }
  let cloEditState = {};

  // A question paper's rows are questions (question_id "Q3"), not CLO statements: label them as such.
  // clo_code stays the internal row key (edit state, saved analyses).
  const isPaperMapping = (mappings) => mappings.length > 0 && mappings.every(m => m.question_id);
  const rowLabel = (m) => (m.question_id ? String(m.question_id) : m.clo_code);

  // ── Question rows (BLOOM-ROWS) ───────────────────────────────────────────
  // One key per row: the question id. Rows used to be keyed by CLO code, and two rows that shared one (KB
  // matches, analyses saved before the engine made codes unique) shared one edit: a change landed on both
  // (audit D11). CLO statements have no question id: their code. A repeated key gets "#2", "#3".
  let cloRowKeys = [];
  function rowKeysOf(mappings) {
    const seen = new Set();
    return mappings.map((m, i) => {
      const base = String((m && (m.question_id || m.clo_code)) || `row-${i + 1}`);
      let key = base;
      for (let k = 2; seen.has(key); k++) key = `${base}#${k}`;
      seen.add(key);
      return key;
    });
  }

  const LEVEL_NAMES = { C1: 'Remember', C2: 'Understand', C3: 'Apply', C4: 'Analyze', C5: 'Evaluate', C6: 'Create' };
  // where a level came from (mapping.level_source); 'teacher' once the teacher set or confirmed it
  const LEVEL_SOURCE_TEXT = {
    printed: 'printed on the paper',
    kb:      'from your knowledge base',
    rules:   'from the wording',
    model:   'from the local model',
    teacher: 'set by you',
  };
  // A model named the way a teacher knows it ("Claude", "the local model")
  const modelLabel = (name) => (/claude|anthropic/i.test(String(name || '')) ? 'Claude'
    : /qwen|gemma|llama|ollama|local/i.test(String(name || '')) ? 'the local model' : (name ? String(name) : 'the AI'));
  // The source line under a level, quietly: where it came from; a model that checked it (BLOOM-CONFIRM-LOW:
  // model_agreed) or disagreed with the wording (level_source 'model', suggested_level = the rules' level).
  function levelSourceText(m, st) {
    if (st.source === 'teacher') return LEVEL_SOURCE_TEXT.teacher;
    if (st.source === 'model') {
      const who = modelLabel(m.level_model);
      return m.suggested_level && m.suggested_level !== st.level
        ? `${who} suggests ${st.level}; the wording says ${m.suggested_level}` : `from ${who}`;
    }
    const base = LEVEL_SOURCE_TEXT[st.source] || '';
    if (m.model_agreed && base) return `${base}, checked by ${modelLabel(m.model_checked_by || m.level_model)}`;
    return base;
  }
  // One quiet line for the whole result when the AI check did not run (BLOOM-CONFIRM-LOW: model_pass); none
  // when it ran fine or was not needed
  function modelPassText(result) {
    const pass = result && result.model_pass;
    const note = String((result && result.model_pass_note) || '');
    if (/offline/i.test(note)) return 'Levels are from the rules; the AI check was skipped (offline).';
    if (pass === 'timed_out') return 'Levels are from the rules; the AI check was skipped (it did not answer in time).';
    if (pass === 'failed') return 'Levels are from the rules; the AI check could not run.';
    return '';
  }

  // A row with no level: a Bangla-only or unreadable question needs one; a refused one is not measurable.
  // Neither reads "REJECTED", and both get the dropdown.
  const noLevelText = (m) => (!m.bangla_only && (m.confidence === 'rejected' || m.confidence === 'flag') ? 'Not measurable' : 'Needs a level');

  // What a row's level cell says. confirm: the teacher should settle the level. HERO-TABLE: a row that carries
  // the engine's needs_confirm follows it exactly (a medium-confidence level is shown quietly when the engine
  // says so). Only rows from a path that sets no needs_confirm (CLO statements, older saved analyses) fall
  // back to the old rule: several levels, or a level below high confidence (D16).
  function rowLevelState(m, edit) {
    const e = edit || {};
    const level = e.bloom_level || m.bloom_level || null;
    const levels = Array.isArray(m.bloom_levels) ? m.bloom_levels.filter(Boolean) : [];
    if (e.confirmed) return { level, levels: level ? [level] : [], confirm: false, badge: null, source: 'teacher' };
    if (!level) return { level: null, levels, confirm: true, badge: noLevelText(m), tone: 'red', source: m.level_source };
    const confirm = m.needs_confirm != null ? !!m.needs_confirm : (levels.length > 1 || m.confidence === 'low' || m.confidence === 'medium');
    return { level, levels, confirm, badge: confirm ? 'Please confirm' : null, tone: 'amber', source: m.level_source };
  }

  // HERO-HEADER: the line above the table is counted from the rows (as the teacher sees them, edits included):
  // how many levels are settled and how many wait for the teacher. It never says "verified" or "no
  // corrections needed": the rows below are the only verdict.
  function cloSummary(mappings, editState, keys) {
    const paper = isPaperMapping(mappings);
    let waiting = 0, noLevel = 0;
    mappings.forEach((m, i) => {
      const st = rowLevelState(m, editState && keys ? editState[keys[i]] : null);
      if (!st.level) noLevel++;
      else if (st.confirm) waiting++;
    });
    const n = mappings.length;   // one level per row
    // "Or" options are one question with a level each: "5 questions, 6 levels"
    const questions = paper ? new Set(mappings.map(m => `${m.section || ''}|${m.alternative_group || m.question_id}`)).size : n;
    const what = paper
      ? `${questions} ${questions === 1 ? 'question' : 'questions'}` + (questions !== n ? `, ${n} levels` : '')
      : `${n} ${n === 1 ? 'CLO' : 'CLOs'}`;
    const settled = n - waiting - noLevel;
    const open = waiting + noLevel;
    let text;
    if (!n) text = 'No questions or CLOs were found in the text.';
    else if (!open) text = `${what}: ${n === 1 ? 'settled' : `all ${n} settled`}`;
    else {
      const parts = [`${settled} settled`];
      if (waiting) parts.push(`${waiting} to confirm`);
      if (noLevel) parts.push(`${noLevel} ${noLevel === 1 ? 'needs' : 'need'} a level`);
      text = `${what}: ${parts.join(', ')}`;
    }
    return { text, open, settled, waiting, noLevel, n,
      hint: open ? 'Choose a level, or press Confirm, in each row that asks for it.' : '' };
  }

  function paintCloSummary(sum) {
    const el = document.getElementById('clo-map-summary');
    if (!el) return;
    el.textContent = sum.text;
    el.classList.toggle('open', sum.open > 0);
    el.classList.toggle('done', sum.open === 0 && sum.n > 0);
    const hint = document.getElementById('clo-map-summary-hint');
    if (hint) hint.textContent = sum.hint;
  }

  // "Or" alternatives in the exports: "Q3(a) (Option 1 of Q3)"
  const exportRowLabel = (m) => rowLabel(m) + (m.alternative_group && m.alternative_option ? ` (Option ${m.alternative_option} of ${m.alternative_group})` : '');
  function exportLevelText(m) {
    if (!m.bloom_level) return noLevelText(m);
    const levels = Array.isArray(m.bloom_levels) ? m.bloom_levels.filter(Boolean) : [];
    const text = levels.length > 1 ? [...levels].sort().join(', ') : `${m.bloom_level} ${m.bloom_name || LEVEL_NAMES[m.bloom_level] || ''}`.trim();
    return text + (rowLevelState(m).confirm ? ' (to confirm)' : '');   // the same rule as the screen's "Please confirm"
  }
  // Snapshot of the most recent result so export buttons can build output
  // from the latest data the professor sees, including edits.
  let cloLastResult = null;
  let cloLastCourseCode = '';
  // id of the saved analysis on screen (migration 008); edits are written back to it
  let cloCurrentAnalysisId = null;
  let cloSaveTimer = null;

  function renderCloMappingResult(result, container, analysisId = null) {
    if (!container) return;
    cloCurrentAnalysisId = analysisId;

    // Reset edit state on every new render
    cloEditState = {};
    cloLastResult = result;

    const mappings = result.clo_mappings || [];
    const dist     = result.level_distribution || {};
    const recs     = result.recommendations || [];
    const verified = !!result.verified;
    const reviewQuality = result.review_quality || 'high';
    const improvements = result.improvements_applied || [];

    const courseInput = document.getElementById('blooms-clo-course');
    cloLastCourseCode = (courseInput && courseInput.value.trim()) || result.course_code || 'ICE301';
    if (courseInput && !courseInput.value.trim() && result.course_code) courseInput.value = result.course_code; // show where it was filed

    // Seed edit state from the AI output so unedited rows still serialise (keyed by question: BLOOM-ROWS)
    cloRowKeys = rowKeysOf(mappings);
    mappings.forEach((m, i) => {
      cloEditState[cloRowKeys[i]] = {
        bloom_level:     m.bloom_level,
        bloom_name:      m.bloom_name,
        suggested_verbs: (m.suggested_verbs || []).slice(),
      };
    });

    const paper = isPaperMapping(mappings);
    const cols = paper ? 6 : 5;

    // The level cell: a dropdown on every row (D16: several-level, refused and Bangla rows had none), a
    // "Please confirm" state with a Confirm button where the engine is not sure, the level the wording
    // suggests when it differs, and where the level came from.
    const levelCell = (m, key) => {
      const st = rowLevelState(m);
      const k = escapeHtml(key);
      const placeholder = st.level ? '' : '<option value="" selected disabled>Choose a level</option>';
      const options = ['C1','C2','C3','C4','C5','C6'].map(lvl => {
        const hint = lvl === m.suggested_level && lvl !== st.level ? ' (the wording)' : '';
        return `<option value="${lvl}"${lvl === st.level ? ' selected' : ''}>${lvl} ${LEVEL_NAMES[lvl]}${hint}</option>`;
      }).join('');
      const badge = st.badge ? `<span class="clo-confirm-badge ${st.tone}" data-row-key="${k}" title="${escapeHtml(m.alignment_note || '')}">${escapeHtml(st.badge)}</span>` : '';
      const confirmBtn = st.confirm && st.level
        ? `<button class="clo-confirm-btn" data-row-key="${k}" title="Keep ${escapeHtml(st.level)} and mark it as checked">Confirm</button>` : '';
      const notes = [
        st.levels.length > 1 ? `Several levels: ${[...st.levels].sort().join(', ')}` : '',
        m.suggested_level && m.suggested_level !== st.level ? `The wording suggests ${m.suggested_level} ${LEVEL_NAMES[m.suggested_level] || ''}.` : '',
      ].filter(Boolean).map(t => `<div class="clo-level-note">${escapeHtml(t)}</div>`).join('');
      const sourceText = levelSourceText(m, st);
      const source = sourceText
        ? `<div class="clo-level-source" data-row-key="${k}">${escapeHtml(sourceText)}</div>` : '';
      // HERO-SELECT: the select is themed by the sheet (text and field colours of the theme, so the level
      // always reads); its level colour is only a thin mark on its left edge (--lvl)
      const lvlMark = st.level ? ` style="--lvl:${getBloomColor(st.level)}"` : '';
      return `<div class="clo-level-cell">
              <div class="clo-level-controls">
                <select class="clo-bloom-select" data-row-key="${k}"${lvlMark} aria-label="Bloom's level for ${k}">${placeholder}${options}</select>
                ${confirmBtn}
              </div>
              ${badge}${notes}${source}
            </div>`;
    };

    let prevSection = null, prevGroup = null;
    const rows = mappings.map((m, i) => {
      const key        = cloRowKeys[i];
      const safeKey    = escapeHtml(key);
      const verbs      = (m.detected_verbs || []).join(', ') || '—';
      const suggested  = (m.suggested_verbs || []).join(', ') || '—';
      const alignRow   = m.alignment_issue
        ? `<tr class="clo-align-row">
             <td colspan="${cols}">
               ${typeof window.fmIcon === 'function' ? window.fmIcon('alert') : ''}<strong>Alignment issue:</strong> ${escapeHtml(m.alignment_note || 'Verb may not match cognitive demand.')}
             </td>
           </tr>`
        : '';

      // a section heading where the paper's section changes; one heading over "Or" alternatives, which are
      // one question: its marks once (the engine's question_marks, one option's worth), never their sum
      let head = '';
      if (paper && m.section && m.section !== prevSection) head += `<tr class="clo-section-row"><td colspan="${cols}">${escapeHtml(m.section)}</td></tr>`;
      if (m.section) prevSection = m.section;
      const groupKey = m.alternative_group ? `${m.section || ''}|${m.alternative_group}` : null;
      if (groupKey && groupKey !== prevGroup) {
        const n = new Set(mappings.filter(x => x.alternative_group === m.alternative_group && (x.section || '') === (m.section || ''))
          .map(x => x.alternative_option)).size;
        const marks = m.question_marks != null ? ` · ${m.question_marks} marks` : '';
        head += `<tr class="clo-alt-row"><td colspan="${cols}">${escapeHtml(m.alternative_group)}: one question, answer one of its ${n} options ("Or")${escapeHtml(marks)}</td></tr>`;
      }
      prevGroup = groupKey;
      const altTag = m.alternative_group && m.alternative_option ? ` <span class="clo-alt-tag">Option ${escapeHtml(m.alternative_option)}</span>` : '';
      const printedClo = m.printed_clo ? `<div class="clo-level-source">${escapeHtml(m.printed_clo)} printed on the paper</div>` : '';
      const ownMarks = m.part_marks ?? m.max_marks;
      const marksCell = paper
        ? `<td class="col-marks">${ownMarks == null ? '—' : escapeHtml(ownMarks)}</td>` : '';

      // HERO-TABLE: one real table; every row has exactly the header's cells, in the same column classes
      return `${head}
        <tr class="clo-row" data-row-key="${safeKey}">
          <td class="col-q">${escapeHtml(rowLabel(m))}${altTag}${printedClo}</td>
          <td class="col-text">${escapeHtml(m.clo_text || '')}</td>
          ${marksCell}
          <td class="col-level">${levelCell(m, key)}</td>
          <td class="col-verbs">${escapeHtml(verbs)}</td>
          <td class="col-suggest">
            <span class="clo-suggested-edit" data-row-key="${safeKey}"
              contenteditable="true" spellcheck="false"
              title="Click to edit (comma-separated)">${escapeHtml(suggested)}</span>
          </td>
        </tr>
        ${alignRow}`;
    }).join('');

    // Distribution bar
    const distItems = ['C1','C2','C3','C4','C5','C6'].map(level => {
      const count = dist[level] || 0;
      if (!count) return '';
      return `<span class="clo-dist-chip" data-level="${level}" style="padding:3px 10px; border-radius:12px; background:${getBloomColor(level)}; color:#fff; font-size:12px; font-weight:600; margin-right:6px;">${level}: ${count}</span>`;
    }).join('');

    // Recommendations
    const recHtml = recs.length
      ? `<div style="margin-top:16px; padding:12px; background:var(--bg-input); border-radius:8px;">
           <strong class="blooms-quiz-label">Recommendations</strong>
           <ul style="margin:8px 0 0 0; padding-left:18px; font-size:13px; color:var(--text);">
             ${recs.map(r => `<li style="margin-bottom:4px;">${escapeHtml(r)}</li>`).join('')}
           </ul>
         </div>`
      : '';

    // HERO-HEADER: the old badge said "Verified — no corrections needed" and "Quality: high" from the model's
    // self-review while rows below said "Please confirm". The header is now counted from the rows; the
    // self-review's own corrections stay listed below it ("What the AI changed").
    const sum = cloSummary(mappings, cloEditState, cloRowKeys);
    void verified; void reviewQuality;
    const verifiedBadge = `<span id="clo-map-summary" class="clo-map-summary ${sum.open ? 'open' : (sum.n ? 'done' : '')}" role="status">${escapeHtml(sum.text)}</span>`;

    const improvementsHtml = improvements.length
      ? `<details class="clo-ai-changes">
           <summary>What the AI self-review changed (${improvements.length})</summary>
           <ul>
             ${improvements.map(c => {
               const code = c.clo_code || '';
               const field = c.field || '';
               const orig = c.original !== undefined && c.original !== null ? String(c.original) : '';
               const corr = c.corrected !== undefined && c.corrected !== null ? String(c.corrected) : '';
               const hasArrow = orig || corr;
               const arrowPart = hasArrow
                 ? ` "${escapeHtml(orig)}" → "${escapeHtml(corr)}"`
                 : '';
               const reason = c.reason ? ` <em>(${escapeHtml(c.reason)})</em>` : '';
               return `<li style="margin-bottom:4px;"><strong>${escapeHtml(code)} ${escapeHtml(field)}:</strong>${arrowPart}${reason}</li>`;
             }).join('')}
           </ul>
         </details>`
      : '';

    container.innerHTML = `
      <div class="clo-map-head">
        <h3>${paper ? 'Question' : 'CLO'} → Bloom's Mapping for ${escapeHtml(cloLastCourseCode)}</h3>
        ${verifiedBadge}
      </div>
      <p id="clo-map-summary-hint" class="clo-map-hint">${escapeHtml(sum.hint)}</p>
      ${modelPassText(result) ? `<p class="clo-map-hint clo-model-pass">${escapeHtml(modelPassText(result))}</p>` : ''}
      ${improvementsHtml}
      <div class="clo-map-scroll">
        <table class="clo-map-table">
          <thead>
            <tr>
              <th class="col-q">${paper ? 'Question' : 'CLO'}</th>
              <th class="col-text">${paper ? 'Question text' : 'Statement'}</th>
              ${paper ? '<th class="col-marks">Marks</th>' : ''}
              <th class="col-level">Bloom's level</th>
              <th class="col-verbs">Detected verbs</th>
              <th class="col-suggest">Suggested verbs</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="clo-dist-line">
        <span class="clo-dist-label">Level distribution</span>
        ${distItems || '<span class="clo-dist-empty">No data</span>'}
      </div>
      ${recHtml}
      <div style="display:flex; gap:10px; margin-top:20px;">
        <button id="btn-clo-copy-md" class="btn-ghost small">Copy as Markdown</button>
        <button id="btn-clo-export-pdf" class="btn-primary small">Export as PDF</button>
        <button id="btn-clo-shadow-edit" class="btn-ghost small" style="margin-left:auto;">Shadow Edit</button>
      </div>`;

    container.classList.remove('hidden');

    wireCloEditHandlers(container);
    wireCloExportHandlers(container);
  }

  // ── Inline edit wiring ───────────────────────────────────────────────────

  // The teacher set or confirmed a row's level: it is theirs now (no question left, source "set by you"),
  // and it is saved to the analysis the marks-sheet join reads.
  function settleRow(container, key, level) {
    if (!key || !LEVEL_NAMES[level]) return;
    const s = cloEditState[key] || (cloEditState[key] = {});
    s.bloom_level = level;
    s.bloom_name  = LEVEL_NAMES[level];
    s.confirmed   = true;
    container.querySelectorAll('.clo-confirm-badge, .clo-confirm-btn').forEach(el => { if (el.dataset.rowKey === key) el.remove(); });
    container.querySelectorAll('.clo-level-source').forEach(el => { if (el.dataset.rowKey === key) el.textContent = LEVEL_SOURCE_TEXT.teacher; });
    recomputeDistributionChips(container);
    // HERO-HEADER: the count above the table follows the teacher's decisions
    if (cloLastResult) paintCloSummary(cloSummary(cloLastResult.clo_mappings || [], cloEditState, cloRowKeys));
    scheduleAnalysisSave();
  }

  function wireCloEditHandlers(container) {
    // Bloom's level dropdown — settles the row (state + recolor + distribution + save)
    container.querySelectorAll('.clo-bloom-select').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const newLvl = e.target.value;
        if (e.target.style && typeof e.target.style.setProperty === 'function') e.target.style.setProperty('--lvl', getBloomColor(newLvl));
        settleRow(container, e.target.dataset.rowKey, newLvl);
      });
    });

    // Confirm keeps the level shown
    container.querySelectorAll('.clo-confirm-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.rowKey;
        const lvl = (cloEditState[key] || {}).bloom_level;
        if (lvl) settleRow(container, key, lvl);
      });
    });

    // Suggested verbs — debounce on blur, store comma-split values
    container.querySelectorAll('.clo-suggested-edit').forEach(span => {
      span.addEventListener('focus', () => {
        span.style.borderColor = 'var(--text-active)';
      });
      span.addEventListener('blur', (e) => {
        const code = e.target.dataset.rowKey;
        const raw  = (e.target.textContent || '').trim();
        const list = raw.split(',').map(v => v.trim()).filter(Boolean);
        if (!cloEditState[code]) cloEditState[code] = {};
        cloEditState[code].suggested_verbs = list;
        span.style.borderColor = 'transparent';
        scheduleAnalysisSave();
      });
    });
  }

  function recomputeDistributionChips(container) {
    const dist = { C1:0, C2:0, C3:0, C4:0, C5:0, C6:0 };
    Object.values(cloEditState).forEach(s => {
      if (s.bloom_level && dist.hasOwnProperty(s.bloom_level)) dist[s.bloom_level]++;
    });
    container.querySelectorAll('.clo-dist-chip').forEach(chip => {
      const lvl = chip.dataset.level;
      if (dist[lvl] > 0) {
        chip.textContent = `${lvl}: ${dist[lvl]}`;
        chip.style.display = '';
      } else {
        chip.style.display = 'none';
      }
    });
  }

  // ── Export handlers ──────────────────────────────────────────────────────

  function wireCloExportHandlers(container) {
    const copyBtn   = container.querySelector('#btn-clo-copy-md');
    const pdfBtn    = container.querySelector('#btn-clo-export-pdf');
    const shadowBtn = container.querySelector('#btn-clo-shadow-edit');

    if (shadowBtn) {
      shadowBtn.addEventListener('click', () => {
        const mappings = getCurrentCloMappings();
        renderShadowEditor(container, mappings);
      });
    }

    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        try {
          const md = buildCloMarkdown();
          await navigator.clipboard.writeText(md);
          const orig = copyBtn.textContent;
          copyBtn.textContent = 'Copied';
          setTimeout(() => { copyBtn.textContent = orig; }, 1500);
        } catch (e) {
          toast('Could not copy to clipboard: ' + e.message, 'error', 6000);
        }
      });
    }

    if (pdfBtn) {
      pdfBtn.addEventListener('click', async () => {
        try {
          pdfBtn.disabled = true;
          const orig = pdfBtn.textContent;
          pdfBtn.textContent = 'Saving…';
          const html = buildCloHtml();
          const res = await window.api.blooms.exportPdf(html);
          if (!res || !res.ok) throw new Error((res && res.error) || 'Export failed');
          pdfBtn.textContent = savedLabel(res);
          showExportNotice(container, res.path || res.filePath);
          setTimeout(() => { pdfBtn.textContent = orig; pdfBtn.disabled = false; }, 2000);
        } catch (e) {
          toast('PDF export failed: ' + e.message, 'error', 6000);
          pdfBtn.disabled = false;
          pdfBtn.textContent = 'Export as PDF';
        }
      });
    }
  }

  // ── Saved analyses (migration 008) ───────────────────────────────────────

  // The result on screen with the professor's edits applied, in the engine's own shape.
  function buildEditedResult() {
    if (!cloLastResult) return null;
    const mappings = (cloLastResult.clo_mappings || []).map((m, i) => {
      const e = cloEditState[cloRowKeys[i]] || {};
      const lvl = e.bloom_level || m.bloom_level;
      const single = !(m.bloom_levels && m.bloom_levels.length > 1);
      return {
        ...m,
        bloom_level: lvl,
        bloom_name: e.bloom_name || m.bloom_name,
        suggested_verbs: e.suggested_verbs || m.suggested_verbs || [],
        ...((single || e.confirmed) && lvl ? { bloom_levels: [lvl], bloom_levels_display: lvl } : {}),
        // set or confirmed by the teacher: nothing left to confirm, and the analysis says who decided
        ...(e.confirmed && lvl ? { needs_confirm: false, level_source: 'teacher', confidence: 'high', blooms_level: lvl, status: 'ACCEPTED' } : {}),
      };
    });
    const dist = {};
    mappings.forEach(m => { if (m.bloom_level) dist[m.bloom_level] = (dist[m.bloom_level] || 0) + 1; });
    return { ...cloLastResult, course_code: cloLastCourseCode, clo_mappings: mappings, level_distribution: dist };
  }

  function scheduleAnalysisSave() {
    if (!cloCurrentAnalysisId || !window.api.blooms.updateAnalysis) return;
    clearTimeout(cloSaveTimer);
    cloSaveTimer = setTimeout(async () => {
      try {
        const res = await window.api.blooms.updateAnalysis(cloCurrentAnalysisId, buildEditedResult());
        if (res && res.ok) loadSavedAnalyses();
      } catch (_) { /* a failed autosave keeps the on-screen edits */ }
    }, 600);
  }

  // EXPORT-PLACE: the button says where the PDF went, from the main process's reply (utils/export-dir.js:
  // the real Desktop, else Documents, else the home folder). It said "Saved to Desktop" whatever happened.
  // A reply without a place names no folder.
  function savedLabel(res) {
    const place = res && res.place;
    if (!place) return 'Saved';
    return `Saved to ${place === 'home folder' ? 'your home folder' : place}`;
  }

  function showExportNotice(container, filePath, id = 'clo-export-notice') {
    if (!container || !filePath) return;
    let note = container.querySelector('#' + id);
    if (!note) {
      note = document.createElement('div');
      note.id = id;
      note.style.cssText = 'margin-top:10px; font-size:12px; color:var(--text-dim); word-break:break-all;';
      container.appendChild(note);
    }
    note.textContent = 'PDF saved: ' + filePath;
  }

  async function loadSavedAnalyses() {
    const box = document.getElementById('blooms-saved-analyses');
    if (!box || !window.api.blooms.listAnalyses) return;
    let rows = [];
    try {
      const res = await window.api.blooms.listAnalyses();
      if (res && res.ok) rows = res.data || [];
    } catch (_) { return; }
    if (!rows.length) {
      box.innerHTML = '<p style="font-size:12px; color:var(--text-dim); margin:0;">Saved analyses appear here after you analyze a paper or CLOs.</p>';
      return;
    }
    box.innerHTML = `
      <h4 style="margin:0 0 8px 0; font-size:14px;">Saved analyses</h4>
      <div>${rows.map(r => `
        <div class="saved-analysis-row" data-id="${r.id}"
          style="display:flex; align-items:center; gap:10px; padding:8px 10px; border:1px solid var(--border);
                 border-radius:8px; margin-bottom:6px; background:var(--bg-card);
                 ${r.id === cloCurrentAnalysisId ? 'border-color:var(--text-active);' : ''}">
          <div style="flex:1; min-width:0;">
            <div style="font-size:13px; font-weight:600;">${escapeHtml(r.course_code)} · ${r.item_count} item${r.item_count === 1 ? '' : 's'}</div>
            <div style="font-size:12px; color:var(--text-dim); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
              ${r.source === 'upload' ? I('file-text', 'Uploaded file') : I('pencil', 'Pasted text')}${escapeHtml(r.title || '')} · ${escapeHtml(formatSavedDate(r.updated_at || r.created_at))}
            </div>
          </div>
          <button class="btn-ghost small saved-analysis-open" data-id="${r.id}">Open</button>
          <button class="btn-ghost small saved-analysis-delete" data-id="${r.id}" style="color:var(--danger);" title="Delete" aria-label="Delete">${I('trash')}</button>
        </div>`).join('')}</div>`;
  }

  // SQLite datetime('now') is UTC without a zone marker
  function formatSavedDate(s) {
    if (!s) return '';
    const d = new Date(String(s).replace(' ', 'T') + 'Z');
    return isNaN(d) ? s : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  }

  function setupSavedAnalysesHandlers() {
    document.addEventListener('click', async (e) => {
      const openBtn = e.target.closest && e.target.closest('.saved-analysis-open');
      const delBtn  = e.target.closest && e.target.closest('.saved-analysis-delete');
      if (openBtn) {
        const res = await window.api.blooms.getAnalysis(Number(openBtn.dataset.id));
        if (!res || !res.ok) { toast('Could not open the analysis: ' + ((res && res.error) || 'unknown error'), 'error', 6000); return; }
        const courseInput = document.getElementById('blooms-clo-course');
        if (courseInput) courseInput.value = res.data.course_code;
        const resultDiv = document.getElementById('blooms-clo-result');
        renderCloMappingResult(res.data.result, resultDiv, res.data.id);
        loadSavedAnalyses();
        if (resultDiv) resultDiv.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (delBtn) {
        const id = Number(delBtn.dataset.id);
        if (!confirm('Delete this saved analysis? Exported PDFs are not affected.')) return;
        const res = await window.api.blooms.deleteAnalysis(id);
        if (!res || !res.ok) { toast('Could not delete the analysis.', 'error', 6000); return; }
        if (id === cloCurrentAnalysisId) cloCurrentAnalysisId = null;
        loadSavedAnalyses();
      }
    });
  }

  // Pull the current state of every row, applying any in-memory edits on top
  // of the original AI mapping.
  function getCurrentCloMappings() {
    if (!cloLastResult) return [];
    return (cloLastResult.clo_mappings || []).map((m, i) => {
      const edits = cloEditState[cloRowKeys[i]] || {};
      const settled = !!(edits.confirmed && edits.bloom_level);
      return {
        row_key:            cloRowKeys[i],
        clo_code:           m.clo_code,
        question_id:        m.question_id || null,
        clo_text:           m.clo_text || '',
        bloom_level:        edits.bloom_level     || m.bloom_level,
        bloom_name:         edits.bloom_name      || m.bloom_name,
        bloom_levels:       settled ? [edits.bloom_level] : (m.bloom_levels || [m.bloom_level]),
        bloom_levels_display: settled ? edits.bloom_level : (m.bloom_levels_display || m.bloom_level),
        detected_verbs:     m.detected_verbs      || [],
        suggested_verbs:    edits.suggested_verbs || m.suggested_verbs || [],
        alignment_issue:    !!m.alignment_issue,
        alignment_note:     m.alignment_note || '',
        confidence:         settled ? 'high' : m.confidence,
        // a row from a path that sets no needs_confirm keeps none, so the exports use the same rule as the screen
        needs_confirm:      settled ? false : (m.needs_confirm == null ? undefined : !!m.needs_confirm),
        level_source:       settled ? 'teacher' : (m.level_source || null),
        bangla_only:        !!m.bangla_only,
        alternative_group:  m.alternative_group || null,
        alternative_option: m.alternative_option || null,
      };
    });
  }

  function buildCloMarkdown() {
    const mappings = getCurrentCloMappings();
    const date = new Date().toLocaleDateString();
    const improvementsCount = (cloLastResult && cloLastResult.improvements_applied)
      ? cloLastResult.improvements_applied.length : 0;

    const paper = isPaperMapping(mappings);
    const header = `# ${paper ? 'Question' : 'CLO'} → Bloom's Mapping for ${cloLastCourseCode}\nGenerated: ${date} by FacultyMind ShadSync OBE Engine\n`;
    const tableHeader = `| ${paper ? 'Question' : 'CLO'} | Bloom's Level | Action Verbs | ${paper ? 'Question text' : 'Statement'} |\n|------|---------------|--------------|-----------|`;
    const rows = mappings.map(m => {
      const verbs = (m.suggested_verbs || []).join(', ');
      const text  = (m.clo_text || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
      // the level on screen (edited or not), never "REJECTED"; "(to confirm)" while the teacher has not
      return `| ${exportRowLabel(m)} | ${exportLevelText(m)} | ${verbs} | ${text} |`;
    }).join('\n');

    // HERO-HEADER: the exports carry the same count as the screen, never "No corrections needed"
    const status = `\n\n**Status:** ${cloSummary(cloLastResult ? cloLastResult.clo_mappings || [] : [], cloEditState, cloRowKeys).text}`;
    const review = improvementsCount > 0
      ? `\n\n**AI self-review:** ${improvementsCount} correction${improvementsCount === 1 ? '' : 's'} applied`
      : '';

    return `${header}\n${tableHeader}\n${rows}${status}${review}\n`;
  }

  function buildCloHtml() {
    const mappings = getCurrentCloMappings();
    const date = new Date().toLocaleDateString();
    const improvementsCount = (cloLastResult && cloLastResult.improvements_applied)
      ? cloLastResult.improvements_applied.length : 0;

    const rows = mappings.map(m => {
      const color = m.bloom_level ? getBloomColor(m.bloom_level) : '#9CA3AF';
      const verbs = (m.suggested_verbs || []).join(', ');
      const text  = m.clo_text || '';
      return `<tr>
        <td style="padding:8px 10px; font-weight:600; border-bottom:1px solid #e5e7eb;">${escapeHtml(exportRowLabel(m))}</td>
        <td style="padding:8px 10px; border-bottom:1px solid #e5e7eb;">${escapeHtml(text)}</td>
        <td style="padding:8px 10px; text-align:center; border-bottom:1px solid #e5e7eb;">
          <span style="padding:3px 10px; border-radius:12px; background:${color}; color:#fff; font-size:11px; font-weight:700;">${escapeHtml(exportLevelText(m))}</span>
        </td>
        <td style="padding:8px 10px; color:#0D9488; border-bottom:1px solid #e5e7eb;">${escapeHtml(verbs)}</td>
      </tr>`;
    }).join('');

    const paper = isPaperMapping(mappings);
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${paper ? 'Question' : 'CLO'} Mapping ${escapeHtml(cloLastCourseCode)}</title>
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; padding: 30px; color: #1F2937; }
        h1 { font-size: 22px; margin-bottom: 4px; }
        .meta { font-size: 12px; color: #6B7280; margin-bottom: 20px; }
        table { width: 100%; border-collapse: collapse; font-size: 12px; }
        thead tr { background: #F3F4F6; text-align: left; }
        thead th { padding: 8px 10px; font-size: 11px; text-transform: uppercase; color: #4B5563; }
        .footer { margin-top: 24px; font-size: 11px; color: #6B7280; }
      </style></head><body>
      <h1>${paper ? 'Question' : 'CLO'} → Bloom's Mapping for ${escapeHtml(cloLastCourseCode)}</h1>
      <div class="meta">Generated ${escapeHtml(date)} by FacultyMind ShadSync OBE Engine</div>
      <table>
        <thead><tr>
          <th>${paper ? 'Question' : 'CLO'}</th><th>${paper ? 'Question text' : 'Statement'}</th><th style="text-align:center;">Bloom's Level</th><th>Suggested Verbs</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="footer">Status: ${escapeHtml(cloSummary(cloLastResult ? cloLastResult.clo_mappings || [] : [], cloEditState, cloRowKeys).text)}${improvementsCount ? ` · AI self-review: ${improvementsCount} correction${improvementsCount === 1 ? '' : 's'} applied` : ''}</div>
    </body></html>`;
  }

  // ── Lesson plan renderer ─────────────────────────────────────────────────

  function renderPlan(plan) {
    topicTitle.innerText = plan.course_topic || 'Generated Lesson Plan';
    duration.innerText = plan.estimated_duration_minutes ? `${plan.estimated_duration_minutes} minutes` : '1 Hour';

    // Summary
    const s = plan.clo_coverage_summary || {};
    // D13: model text is escaped ("vector<int>" in a quiz question used to be eaten as markup)
    summary.innerHTML = Object.entries(s).map(([c, val]) => `${escapeHtml(c)}: ${escapeHtml(val)}`).join(' | ');
    summary.innerHTML += ` &nbsp; <button id="btn-blooms-save-shadsync" class="btn-ghost small" style="margin-left:12px;">Save Outcomes to ShadSync</button>`
      + ` <span id="blooms-save-target" class="blooms-save-target"></span>`;

    // Plan Items
    const html = (plan.lesson_plan || []).map(item => {
      const bColor  = getBloomColor(item.bloom_level);
      const quizzes = (item.quiz_questions || []).map(q => `<li>${escapeHtml(q)}</li>`).join('');

      return `
      <div style="border:1px solid var(--border); border-radius:8px; padding:15px; background:var(--bg-card); color:var(--text)">
        <div style="display:flex; justify-content:space-between; margin-bottom:10px">
          <h4 style="margin:0; font-size:15px">${escapeHtml(item.topic)}</h4>
          <div style="display:flex; gap:8px">
            <span style="font-size:11px; padding:3px 8px; border-radius:6px; background:${bColor}; color:#fff">${escapeHtml(item.bloom_level)} ${escapeHtml(item.bloom_name)}</span>
            <span style="font-size:11px; padding:3px 8px; border-radius:6px; background:var(--bg-input); color:var(--text-secondary)">Suggests ${escapeHtml(item.suggested_clo)}</span>
          </div>
        </div>
        <p style="font-size:13px; margin:0 0 10px 0; color:var(--text-dim)"><strong>Outcome:</strong> ${escapeHtml(item.learning_outcome)}</p>
        <p style="font-size:13px; margin:0 0 10px 0; color:var(--text-dim)"><strong>Activity:</strong> ${escapeHtml(item.teaching_activity)}</p>
        <div style="background:var(--bg-input); border-radius:6px; padding:10px;">
          <strong class="blooms-quiz-label">Quiz questions</strong>
          <ul style="margin:5px 0 0 0; padding-left:20px; font-size:13px; color:var(--text)">${quizzes}</ul>
        </div>
      </div>`;
    }).join('');

    planList.innerHTML = html;
    resultArea.classList.remove('hidden');

    // SAVE-OUTCOMES-COURSE: the outcomes go to the course in the CLO Mapper's Course Code box (they always went
    // to ICE301), the line next to the button says which, and CLOs the course already has are replaced only
    // after the teacher agrees (they used to be overwritten without a word).
    const target = document.getElementById('blooms-save-target');
    const courseBox = document.getElementById('blooms-clo-course');
    const showTarget = () => {
      if (!target) return;
      const code = saveCourseCode();
      target.textContent = code ? `Saves to ${code}` : 'Type the course code in the CLO Mapper tab first';
    };
    showTarget();
    if (courseBox && !courseBox.dataset.saveTargetWired) {
      courseBox.dataset.saveTargetWired = '1';
      courseBox.addEventListener('input', () => {
        const t = document.getElementById('blooms-save-target');
        if (t) { const code = saveCourseCode(); t.textContent = code ? `Saves to ${code}` : 'Type the course code in the CLO Mapper tab first'; }
      });
    }
    document.getElementById('btn-blooms-save-shadsync').addEventListener('click', (e) => saveOutcomesToShadSync(plan, e.target));
  }

  function saveCourseCode() {
    const box = document.getElementById('blooms-clo-course');
    return String((box && box.value) || '').trim().toUpperCase();
  }

  async function saveOutcomesToShadSync(plan, btn) {
    const course = saveCourseCode();
    if (!course) {
      toast('Type the course code in the CLO Mapper tab\'s Course Code box, then press Save Outcomes to ShadSync again.', 'error', 7000);
      return;
    }
    // one outcome per CLO code (the first item that suggests it), as ShadSync keeps one row per code
    const outcomes = [];
    for (const item of (plan.lesson_plan || [])) {
      const code = String(item.suggested_clo || '').trim().toUpperCase();
      if (/^CLO\d+$/.test(code) && !outcomes.some(o => o.code === code)) outcomes.push({ code, item });
    }
    if (!outcomes.length) { toast('This lesson plan suggests no CLO codes, so there is nothing to save.', '', 5000); return; }

    const data = await window.api.shadsync.data(course);
    if (!data || !data.ok) {
      toast(`There is no course ${course} in ShadSync yet. Import its marks sheet in ShadSync first, then save again.`, 'error', 8000);
      return;
    }
    const existing = new Map(((data.data && data.data.clos) || []).map(c => [String(c.code).toUpperCase(), c]));
    const clash = outcomes.filter(o => existing.has(o.code)).map(o => o.code);
    let save = outcomes;
    if (clash.length) {
      const fresh = outcomes.filter(o => !existing.has(o.code)).map(o => o.code);
      const ok = confirm(`${course} already has ${clash.join(', ')}. Saving replaces their wording and Bloom's level with this lesson plan's.\n\n`
        + (fresh.length ? `Press OK to replace them, or Cancel to save only the new ${fresh.length === 1 ? 'CLO' : 'CLOs'} (${fresh.join(', ')}).`
                        : 'Press OK to replace them, or Cancel to save nothing.'));
      if (!ok) save = outcomes.filter(o => !existing.has(o.code));
      if (!save.length) { toast(`Nothing was saved. ${course}'s CLOs are unchanged.`, '', 5000); return; }
    }

    btn.textContent = 'Saving…';
    btn.disabled = true;
    let saved = 0;
    const errors = [];
    for (const { code, item } of save) {
      const level = /^C[1-6]$/i.test(String(item.bloom_level || '')) ? String(item.bloom_level).toUpperCase() : item.bloom_name;
      const old = existing.get(code);
      const res = await window.api.shadsync.saveClo({ courseId: course, code, description: item.learning_outcome, bloomLevel: level,
        weight: old && old.weight != null ? old.weight : 1 });
      if (res && res.ok) saved++; else errors.push(`${code}: ${(res && res.error) || 'not saved'}`);
    }
    btn.disabled = false;
    btn.textContent = 'Save Outcomes to ShadSync';
    const replaced = save.filter(o => existing.has(o.code)).length;
    const msg = `Saved ${saved} ${saved === 1 ? 'CLO' : 'CLOs'} to ${course}` + (replaced ? ` (${replaced} replaced)` : '') + '.';
    if (errors.length) toast(`${msg} Not saved: ${errors.join('; ')}`, 'error', 8000);
    else toast(msg, 'success', 5000);
    const t = document.getElementById('blooms-save-target');
    if (t) t.textContent = msg;
  }

  // ── Syllabus Mapper handlers ─────────────────────────────────────────────

  function setupSyllabusHandlers() {
    const fileInput = document.getElementById('syllabus-file-input');
    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        if (e.target.files?.[0]) runSyllabusAnalysis(e.target.files[0]);
      });
    }

    // Manual paste toggle
    document.addEventListener('click', (e) => {
      if (e.target?.id === 'btn-syllabus-manual-toggle') {
        const sec = document.getElementById('syllabus-manual-section');
        if (sec) sec.classList.toggle('hidden');
      }
      if (e.target?.id === 'btn-syllabus-analyze-manual') {
        runSyllabusManualAnalysis();
      }
    });

    if (window.api?.blooms?.onSyllabusProgress) {
      window.api.blooms.onSyllabusProgress((data) => {
        const el = document.getElementById('syllabus-progress');
        if (el) {
          el.classList.remove('hidden');
          el.innerHTML = `${I(data.step === 'done' ? 'check' : 'clock')}${escapeHtml(data.detail || data.step)}`;
        }
      });
    }
  }

  async function runSyllabusManualAnalysis() {
    const cosText   = (document.getElementById('syllabus-cos-input') || {}).value || '';
    const weeksText = (document.getElementById('syllabus-weeks-input') || {}).value || '';
    if (cosText.trim().length < 20 || weeksText.trim().length < 20) {
      toast('Please paste both Course Outcome text and Weekly topic text (at least 20 characters each).');
      return;
    }
    const progressEl = document.getElementById('syllabus-progress');
    const resultEl   = document.getElementById('syllabus-result');
    if (progressEl) { progressEl.classList.remove('hidden'); progressEl.innerHTML = I('clock') + 'Analyzing manual input…'; }
    if (resultEl) resultEl.classList.add('hidden');

    try {
      const res = await window.api.blooms.analyzeSyllabusManual(cosText, weeksText);
      if (!res.ok) throw new Error(res.error);
      renderSyllabusResult(res.result, resultEl);
      if (progressEl) progressEl.classList.add('hidden');
    } catch (e) {
      if (progressEl) progressEl.innerHTML = `${I('alert', 'Error')}${escapeHtml(e.message)}`;
      toast('Manual analysis failed: ' + e.message, 'error', 6000);
    }
  }

  async function runSyllabusAnalysis(file) {
    const mimeType = getMimeType(file);
    if (!['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'].includes(mimeType)) {
      toast('Please upload a PDF or DOCX course profile document.');
      return;
    }

    const progressEl = document.getElementById('syllabus-progress');
    const resultEl   = document.getElementById('syllabus-result');
    const dropZone   = document.getElementById('syllabus-drop-zone');

    if (progressEl) { progressEl.classList.remove('hidden'); progressEl.innerHTML = I('clock') + 'Reading the document…'; }
    if (resultEl)   resultEl.classList.add('hidden');
    if (dropZone)   dropZone.style.opacity = '0.5';

    try {
      const buffer = await file.arrayBuffer();
      const res = await window.api.blooms.analyzeSyllabus(buffer, mimeType);
      if (!res.ok) throw new Error(res.error);
      renderSyllabusResult(res.result, resultEl);
      if (progressEl) progressEl.classList.add('hidden');
    } catch (e) {
      if (progressEl) { progressEl.innerHTML = `${I('alert', 'Error')}${escapeHtml(e.message)}`; }
      toast('Syllabus analysis failed: ' + e.message, 'error', 6000);
    } finally {
      if (dropZone) dropZone.style.opacity = '1';
    }
  }

  // ── Syllabus Doctor words (SYL-UI) ───────────────────────────────────────
  // The screen, the Markdown and the PDF take every label from here, so the three agree with each other
  // and with the engine (syllabus-mapper.js: assessOutcomes, _report, _notCoveredGap). A result made
  // before the statuses existed is read the safe way: nothing is "OK" unless the engine said ALIGNED, and
  // an old DOMAIN_MISMATCH is a NOT_COVERED finding to check.

  const SYL_HEALTH = {
    ALIGNED:           { label: 'Fully aligned',        cls: 'fm-health-aligned', color: '#10B981' },
    MINOR_GAPS:        { label: 'Minor gaps',           cls: 'fm-health-minor',   color: '#F59E0B' },
    NEEDS_REVIEW:      { label: 'Needs review',         cls: 'fm-health-review',  color: '#EF4444' },
    INCOMPLETE:        { label: 'Not fully checked',    cls: 'fm-health-minor',   color: '#F59E0B' },
    EXTRACTION_FAILED: { label: 'Could not be checked', cls: 'fm-health-failed',  color: '#6B7280' },
  };
  function sylHealth(summary) {
    return SYL_HEALTH[(summary || {}).overallHealth] || SYL_HEALTH.NEEDS_REVIEW;
  }

  // firm: said as a fact (counts as a gap). Not firm: "Please check", never worded as a fact.
  function sylGapInfo(gap) {
    const g = gap || {};
    const type = g.gap_type === 'DOMAIN_MISMATCH' ? 'NOT_COVERED' : String(g.gap_type || '');
    if (type === 'NON_MEASURABLE_VERB') return { type, firm: true,  label: 'Non-measurable verb',    card: 'non-measurable', badge: 'measure',     pulse: '' };
    if (type === 'LEVEL_MISMATCH')      return { type, firm: true,  label: 'Level mismatch',         card: 'level-mismatch', badge: 'level',       pulse: 'warn' };
    if (type === 'NOT_COVERED' && g.certainty === 'none') {
      return                                   { type, firm: true,  label: 'Not taught in any week', card: 'not-covered',    badge: 'not-covered', pulse: '' };
    }
    // certainty 'part', an old DOMAIN_MISMATCH, or a type this screen does not know
    return                                     { type, firm: false, label: 'Please check',           card: 'to-check',       badge: 'to-check',    pulse: 'warn' };
  }

  const SYL_STATUS = {
    ALIGNED:       { key: 'ALIGNED',       label: 'OK',          cls: 'fm-status-ok',        color: '#065F46', bg: '#D1FAE5' },
    GAP:           { key: 'GAP',           label: 'Gap',         cls: 'fm-status-gap',       color: '#DC2626', bg: '#FEE2E2' },
    CHECK:         { key: 'CHECK',         label: 'Check',       cls: 'fm-status-check',     color: '#B45309', bg: '#FEF3C7' },
    NOT_EVALUATED: { key: 'NOT_EVALUATED', label: 'Not checked', cls: 'fm-status-unchecked', color: '#4B5563', bg: '#E5E7EB' },
  };
  function sylOutcomeStatus(co, gaps) {
    const s = co && SYL_STATUS[co.status];
    if (s) return s;
    // no status (a result from before 25 Dec): a firm finding is a gap, another finding a check,
    // and an outcome with no finding was never shown to be aligned
    const own = (gaps || []).filter(g => g && co && g.co === co.code).map(sylGapInfo);
    return own.some(i => i.firm) ? SYL_STATUS.GAP : own.length ? SYL_STATUS.CHECK : SYL_STATUS.NOT_EVALUATED;
  }

  const SYL_AI_TAG = 'AI suggestion, not your outcome';
  function sylIsGenerated(co, result) {
    const r = result || {};
    return !!((co && co.source === 'generated') || (r.summary || {}).outcomesSource === 'generated'
      || (r.diagnostics || {}).outcomesGenerated === true);
  }

  // "2 gaps, 1 to check, 1 not checked"
  function sylFindingsLine(result) {
    const r = result || {};
    const s = r.summary || {};
    const gaps = r.alignmentGaps || [];
    const cos = r.courseOutcomes || [];
    const num = (v, fallback) => (Number.isFinite(v) ? v : fallback());
    const firm = num(s.firmGaps, () => gaps.filter(g => sylGapInfo(g).firm).length);
    const toCheck = num(s.outcomesToCheck, () => cos.filter(c => sylOutcomeStatus(c, gaps).key === 'CHECK').length);
    const notChecked = num(s.notEvaluated, () => cos.filter(c => sylOutcomeStatus(c, gaps).key === 'NOT_EVALUATED').length);
    const parts = [`${firm} gap${firm === 1 ? '' : 's'}`];
    if (toCheck) parts.push(`${toCheck} to check`);
    if (notChecked) parts.push(`${notChecked} not checked`);
    return parts.join(', ');
  }

  // What to say when no finding is listed. The "all aligned" sentence only for ALIGNED.
  function sylNoFindingsText(summary) {
    switch ((summary || {}).overallHealth) {
      case 'ALIGNED':           return { ok: true,  text: 'All Course Outcomes are aligned with the weekly syllabus content.' };
      case 'INCOMPLETE':        return { ok: false, text: 'No gaps among the outcomes that could be checked, but some could not be checked. See the Course Outcomes list for the reason.' };
      case 'EXTRACTION_FAILED': return { ok: false, text: 'Nothing was checked: the course outcomes or the weekly plan could not be read. Paste them with the manual option to check the plan.' };
      default:                  return { ok: false, text: 'No findings are listed for this course profile.' };
    }
  }

  function renderSyllabusResult(result, container) {
    if (!container) return;

    const { courseOutcomes = [], weeklyTopics = [], alignmentGaps = [], summary = {}, diagnostics } = result || {};

    const health = sylHealth(summary);
    const healthClass = health.cls;
    const healthLabel = health.label;

    // Diagnostics notice
    const diagnosticsHtml = diagnostics?.suggestion
      ? `<div class="fm-notice-banner warn fm-animate">
           <span class="fm-notice-icon">${I('alert', 'Warning')}</span>
           <div>
             <strong>Extraction Notice</strong><br/>
             ${escapeHtml(diagnostics.suggestion)}
             <div style="margin-top:6px; font-size:11px; opacity:0.7;">
               Strategy: <code>${escapeHtml(diagnostics.strategy || 'unknown')}</code>
               · ${diagnostics.cosFound || 0} COs · ${diagnostics.weeksFound || 0} weeks
             </div>
           </div>
         </div>` : '';

    // Gap cards
    const termChips = (label, list) => (Array.isArray(list) && list.length
      ? `<div class="syl-gap-terms"><span class="syl-gap-terms-label">${escapeHtml(label)}</span>${list.map(t => `<span class="fm-verb-chip">${escapeHtml(t)}</span>`).join('')}</div>`
      : '');

    const gapCards = alignmentGaps.map((gap, i) => {
      const info = sylGapInfo(gap);

      const verbChips = (gap.suggested_verbs || []).map(v =>
        `<span class="fm-verb-chip">${escapeHtml(v)}</span>`
      ).join('');

      // a NOT_COVERED finding has no rewrite (an empty string): no box and no Copy button then
      const rewrite = String(gap.suggested_rewrite || '').trim();
      const rewriteId = `rewrite-${i}`;
      const terms = info.type === 'NOT_COVERED'
        ? termChips('Not in any week:', gap.missing_terms) + termChips('Named in the plan:', gap.named_terms)
        : '';

      return `
        <div class="fm-gap-card ${info.card} fm-animate" style="animation-delay:${i * 50}ms">
          <div class="fm-gap-header">
            <span class="fm-gap-pulse ${info.pulse}"></span>
            <span class="fm-gap-co-label">${escapeHtml(gap.co)}</span>
            <span class="fm-gap-type-badge ${info.badge}">${escapeHtml(info.label)}</span>
          </div>
          <p class="fm-gap-description">${escapeHtml(gap.gap_description || '')}</p>
          ${terms}
          ${gap.expected_level ? `
            <div style="margin-bottom:10px; font-size:12px; color:var(--text-dim);">
              <strong>Recommended:</strong>
              <span class="fm-level-pill" style="background:${getBloomColor(gap.expected_level)}22; color:${getBloomColor(gap.expected_level)}; margin-left:6px;">
                ${escapeHtml(gap.expected_level)} ${escapeHtml(gap.expected_level_name || '')}
              </span>
            </div>` : ''}
          ${verbChips ? `<div class="fm-verb-chips">${verbChips}</div>` : ''}
          ${rewrite ? `
            <div class="fm-rewrite-box" style="margin-top:12px;">
              <div class="fm-rewrite-text" id="${rewriteId}">"${escapeHtml(rewrite)}"</div>
              <button class="fm-copy-btn" data-action="copy-text" data-arg="${rewriteId}">Copy</button>
            </div>` : ''}
        </div>`;
    }).join('');

    // CO rows: the engine's status per outcome (OK only for ALIGNED), its reason, and a tag on outcomes
    // the AI wrote (they are suggestions and were not checked)
    const coRows = courseOutcomes.map(co => {
      const st = sylOutcomeStatus(co, alignmentGaps);
      const aiTag = sylIsGenerated(co, result) ? `<span class="syl-ai-tag">${escapeHtml(SYL_AI_TAG)}</span>` : '';
      const reason = co.status_reason ? `<span class="syl-co-reason">${escapeHtml(co.status_reason)}</span>` : '';
      const pulse = st.key === 'GAP' ? '<span class="fm-gap-pulse" style="width:6px;height:6px;"></span> ' : '';
      return `
        <div class="fm-co-row syl-co-row fm-animate" data-status="${escapeHtml(st.key)}">
          <span class="fm-co-code">${escapeHtml(co.code)}</span>
          <span class="fm-co-text">${aiTag}${escapeHtml((co.text || '').slice(0, 140))}${(co.text || '').length > 140 ? '…' : ''}${reason}</span>
          <span class="${st.cls}" title="${escapeHtml(co.status_reason || '')}">${pulse}${escapeHtml(st.label)}</span>
        </div>`;
    }).join('');

    // Weekly rows
    const bloomColors = { C1:'#94A3B8', C2:'#38BDF8', C3:'#2563EB', C4:'#8B5CF6', C5:'#D946EF', C6:'#F43F5E' };
    const weekRows = weeklyTopics.map(w => {
      const color = bloomColors[w.mappedLevel] || null;
      const levelPill = w.mappedLevel
        ? `<span class="fm-level-pill" style="background:${color}22; color:${color};">${escapeHtml(w.mappedLevel)} ${escapeHtml(w.mappedLevelName || '')}</span>`
        : `<span style="color:var(--text-dim); font-size:12px;">—</span>`;
      const verbs = (w.mappedVerbs || []).slice(0, 3).map(v =>
        `<span class="fm-verb-chip" style="font-size:10px;">${escapeHtml(v)}</span>`
      ).join('');
      return `<tr>
        <td style="font-weight:700; color:var(--text-dim); white-space:nowrap;">${escapeHtml(w.week)}</td>
        <td style="color:var(--text); max-width:300px;">${escapeHtml((w.topics || '').slice(0, 120))}${(w.topics||'').length > 120 ? '…' : ''}</td>
        <td>${levelPill}</td>
        <td><div class="fm-verb-chips" style="margin:0;">${verbs || '<span style="color:var(--text-dim);font-size:11px;">—</span>'}</div></td>
      </tr>`;
    }).join('');

    container.innerHTML = `
      <div class="fm-report-header">
        <h3 class="fm-report-title">Syllabus Alignment Report</h3>
        <span class="fm-health-badge ${healthClass}">${escapeHtml(healthLabel)}</span>
        <span class="fm-report-meta">${courseOutcomes.length} COs · ${weeklyTopics.length} weeks · ${escapeHtml(sylFindingsLine(result))}</span>
        <div class="fm-export-row">
          <button id="btn-syllabus-copy-md" class="fm-copy-btn">Copy as Markdown</button>
          <button id="btn-syllabus-export-pdf" class="btn-primary small">Export as PDF</button>
        </div>
      </div>

      ${diagnosticsHtml}

      ${alignmentGaps.length > 0
        ? `<div style="margin-bottom:20px;">
             <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.6px; color:var(--fm-gap-text); margin-bottom:10px;">
               Alignment findings (${alignmentGaps.length})
             </div>
             ${gapCards}
           </div>`
        : (() => {
            const nf = sylNoFindingsText(summary);
            return `<div class="fm-notice-banner ${nf.ok ? 'info' : 'warn'} fm-animate">
             <div>${escapeHtml(nf.text)}</div>
           </div>`;
          })()}

      <details class="fm-accordion fm-animate" style="margin-bottom:12px;">
        <summary>Course Outcomes (${courseOutcomes.length})</summary>
        <div class="fm-accordion-body">
          ${coRows || '<p style="color:var(--text-dim);font-size:13px;">No Course Outcomes detected.</p>'}
        </div>
      </details>

      <details class="fm-accordion fm-animate">
        <summary>Unit / Topic Mapping (${weeklyTopics.length} units)</summary>
        <div class="fm-accordion-body" style="padding:0; overflow-x:auto;">
          <table class="fm-week-table">
            <thead><tr>
              <th>Unit</th><th>Topics</th><th>Bloom's Level</th><th>Suggested Verbs</th>
            </tr></thead>
            <tbody>${weekRows || '<tr><td colspan="4" style="padding:16px;text-align:center;color:var(--text-dim);">No unit topics detected.</td></tr>'}</tbody>
          </table>
        </div>
      </details>`;

    container.classList.remove('hidden');
    wireSyllabusExportHandlers(container, result);
  }

  // ── Syllabus export handlers ─────────────────────────────────────────────

  let _lastSyllabusResult = null;

  function wireSyllabusExportHandlers(container, result) {
    _lastSyllabusResult = result;

    const copyBtn = container.querySelector('#btn-syllabus-copy-md');
    const pdfBtn  = container.querySelector('#btn-syllabus-export-pdf');

    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        try {
          const md = buildSyllabusMarkdown(result);
          await navigator.clipboard.writeText(md);
          const orig = copyBtn.textContent;
          copyBtn.textContent = 'Copied';
          setTimeout(() => { copyBtn.textContent = orig; }, 1500);
        } catch (e) {
          toast('Could not copy to clipboard: ' + e.message, 'error', 6000);
        }
      });
    }

    if (pdfBtn) {
      pdfBtn.addEventListener('click', async () => {
        try {
          pdfBtn.disabled = true;
          const orig = pdfBtn.textContent;
          pdfBtn.textContent = 'Saving…';
          const html = buildSyllabusHtml(result);
          const res = await window.api.blooms.exportPdf(html);
          if (!res || !res.ok) throw new Error((res && res.error) || 'Export failed');
          pdfBtn.textContent = savedLabel(res);
          showExportNotice(container, res.path || res.filePath, 'syllabus-export-notice');
          setTimeout(() => { pdfBtn.textContent = orig; pdfBtn.disabled = false; }, 2000);
        } catch (e) {
          toast('PDF export failed: ' + e.message, 'error', 6000);
          pdfBtn.disabled = false;
          pdfBtn.textContent = 'Export as PDF';
        }
      });
    }
  }

  function buildSyllabusMarkdown(result) {
    const { courseOutcomes = [], weeklyTopics = [], alignmentGaps = [], summary = {} } = result || {};
    const date = new Date().toLocaleDateString();
    const cell = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

    let md = `# Syllabus Alignment Report\n\n`;
    md += `**Generated:** ${date} by FacultyMind ShadSync OBE Engine\n`;
    md += `**Status:** ${sylHealth(summary).label}\n`;
    md += `**Summary:** ${courseOutcomes.length} Course Outcomes · ${weeklyTopics.length} weeks · ${sylFindingsLine(result)}\n\n`;

    if (alignmentGaps.length > 0) {
      md += `## Alignment findings\n\n`;
      for (const g of alignmentGaps) {
        const info = sylGapInfo(g);
        md += `### ${g.co} — ${info.label}\n\n`;
        md += `**${info.firm ? 'Issue' : 'To check'}:** ${g.gap_description || ''}\n\n`;
        if (g.expected_level) md += `**Recommended Level:** ${`${g.expected_level} ${g.expected_level_name || ''}`.trim()}\n\n`;
        if ((g.suggested_verbs || []).length) md += `**Suggested Verbs:** ${g.suggested_verbs.join(', ')}\n\n`;
        if (info.type === 'NOT_COVERED' && (g.missing_terms || []).length) md += `**Not in any week:** ${g.missing_terms.join(', ')}\n\n`;
        if (info.type === 'NOT_COVERED' && (g.named_terms || []).length) md += `**Named in the plan:** ${g.named_terms.join(', ')}\n\n`;
        const rewrite = String(g.suggested_rewrite || '').trim();
        if (rewrite) md += `**Suggested Rewrite:**\n> ${rewrite}\n\n`;
      }
    } else {
      const nf = sylNoFindingsText(summary);
      md += nf.ok ? `## All aligned\n\n${nf.text}\n\n` : `## No findings listed\n\n${nf.text}\n\n`;
    }

    md += `## Course Outcomes\n\n`;
    md += `| CO | Statement | Status | Why |\n|----|-----------|--------|-----|\n`;
    for (const co of courseOutcomes) {
      const st = sylOutcomeStatus(co, alignmentGaps);
      const text = (sylIsGenerated(co, result) ? `(${SYL_AI_TAG}) ` : '') + (co.text || '');
      md += `| ${cell(co.code)} | ${cell(text)} | ${st.label} | ${cell(co.status_reason || '')} |\n`;
    }
    md += '\n';

    md += `## Unit / Topic Mapping\n\n`;
    md += `| Unit | Topics | Bloom's Level | Suggested Verbs |\n|------|--------|---------------|------------------|\n`;
    for (const w of weeklyTopics) {
      const lvl    = w.mappedLevel ? `${w.mappedLevel} ${w.mappedLevelName}` : '—';
      const verbs  = (w.mappedVerbs || []).slice(0, 3).join(', ') || '—';
      const topics = (w.topics || '').replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 200);
      md += `| ${w.week} | ${topics} | ${lvl} | ${verbs} |\n`;
    }
    md += '\n';

    return md;
  }

  function buildSyllabusHtml(result) {
    const { courseOutcomes = [], weeklyTopics = [], alignmentGaps = [], summary = {} } = result || {};
    const date = new Date().toLocaleDateString();

    const health = sylHealth(summary);
    const healthColor = health.color;
    const healthLabel = health.label;

    const nf = sylNoFindingsText(summary);
    const gapsHtml = alignmentGaps.length === 0
      ? `<div style="padding:14px 18px; background:${nf.ok ? '#D1FAE5' : '#F3F4F6'}; border-radius:8px; color:${nf.ok ? '#065F46' : '#374151'}; margin-bottom:20px;">${escapeHtml(nf.text)}</div>`
      : alignmentGaps.map(g => {
          const info = sylGapInfo(g);
          // firm findings in red; "Please check" in amber, never worded as a fact
          const c = info.firm ? { border: '#FCA5A5', bg: '#FEF2F2', title: '#DC2626' } : { border: '#FCD34D', bg: '#FFFBEB', title: '#B45309' };
          const verbs  = (g.suggested_verbs || []).join(', ');
          const rewrite = String(g.suggested_rewrite || '').trim();
          const terms = (label, list) => (info.type === 'NOT_COVERED' && Array.isArray(list) && list.length
            ? `<p style="font-size:13px; margin:0 0 6px 0;"><strong>${label}</strong> ${escapeHtml(list.join(', '))}</p>` : '');
          return `
            <div style="border:1px solid ${c.border}; border-radius:10px; padding:18px; margin-bottom:14px; background:${c.bg}; page-break-inside:avoid;">
              <div style="font-size:13px; font-weight:700; color:${c.title}; margin-bottom:8px;">${escapeHtml(g.co)} — ${escapeHtml(info.label)}</div>
              <p style="font-size:13px; color:#374151; margin:0 0 10px 0;">${escapeHtml(g.gap_description || '')}</p>
              ${g.expected_level ? `<p style="font-size:13px; margin:0 0 6px 0;"><strong>Recommended Level:</strong> ${escapeHtml(g.expected_level)} ${escapeHtml(g.expected_level_name || '')}</p>` : ''}
              ${verbs ? `<p style="font-size:13px; margin:0 0 10px 0;"><strong>Suggested Verbs:</strong> ${escapeHtml(verbs)}</p>` : ''}
              ${terms('Not in any week:', g.missing_terms)}
              ${terms('Named in the plan:', g.named_terms)}
              ${rewrite ? `<div style="background:#FEF3C7; border-left:3px solid #F59E0B; padding:10px 14px; font-size:13px; color:#78350F; font-style:italic;">
                <strong style="font-style:normal;">Suggested Rewrite:</strong><br/>"${escapeHtml(rewrite)}"
              </div>` : ''}
            </div>`;
        }).join('');

    const coRows = courseOutcomes.map(co => {
      const st = sylOutcomeStatus(co, alignmentGaps);
      const statusBadge = `<span style="padding:2px 8px; border-radius:10px; background:${st.bg}; color:${st.color}; font-size:11px; font-weight:700; white-space:nowrap;">${escapeHtml(st.label)}</span>`;
      const aiTag = sylIsGenerated(co, result)
        ? `<div style="font-size:11px; font-weight:700; color:#B45309; margin-bottom:2px;">${escapeHtml(SYL_AI_TAG)}</div>` : '';
      const reason = co.status_reason ? `<div style="font-size:11px; color:#6B7280; margin-top:3px;">${escapeHtml(co.status_reason)}</div>` : '';
      return `<tr>
        <td style="padding:8px 12px; font-weight:700; vertical-align:top; border-bottom:1px solid #e5e7eb;">${escapeHtml(co.code)}</td>
        <td style="padding:8px 12px; vertical-align:top; border-bottom:1px solid #e5e7eb;">${aiTag}${escapeHtml(co.text)}${reason}</td>
        <td style="padding:8px 12px; text-align:center; border-bottom:1px solid #e5e7eb;">${statusBadge}</td>
      </tr>`;
    }).join('');

    const bloomColors = { C1:'#94A3B8', C2:'#38BDF8', C3:'#2563EB', C4:'#8B5CF6', C5:'#D946EF', C6:'#F43F5E' };
    const weekRows = weeklyTopics.map(w => {
      const color = bloomColors[w.mappedLevel] || '#9CA3AF';
      const lvlBadge = w.mappedLevel
        ? `<span style="padding:2px 8px; border-radius:10px; background:${color}; color:#fff; font-size:11px; font-weight:700;">${escapeHtml(w.mappedLevel)} ${escapeHtml(w.mappedLevelName)}</span>`
        : '<span style="color:#9CA3AF;">—</span>';
      const verbs = (w.mappedVerbs || []).slice(0, 3).join(', ') || '—';
      return `<tr>
        <td style="padding:6px 12px; font-weight:600; vertical-align:top; border-bottom:1px solid #e5e7eb;">${escapeHtml(w.week)}</td>
        <td style="padding:6px 12px; vertical-align:top; border-bottom:1px solid #e5e7eb; font-size:12px;">${escapeHtml((w.topics || '').slice(0, 200))}</td>
        <td style="padding:6px 12px; text-align:center; vertical-align:top; border-bottom:1px solid #e5e7eb;">${lvlBadge}</td>
        <td style="padding:6px 12px; vertical-align:top; border-bottom:1px solid #e5e7eb; font-size:12px; color:#0D9488;">${escapeHtml(verbs)}</td>
      </tr>`;
    }).join('');

    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Syllabus Alignment Report</title>
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; padding: 30px; color: #1F2937; }
        h1 { font-size: 22px; margin-bottom: 4px; }
        h2 { font-size: 16px; margin-top: 24px; margin-bottom: 12px; border-bottom: 1px solid #E5E7EB; padding-bottom: 6px; }
        .meta { font-size: 12px; color: #6B7280; margin-bottom: 4px; }
        .badge { display: inline-block; padding: 4px 12px; border-radius: 12px; background: ${healthColor}; color: #fff; font-size: 12px; font-weight: 700; margin-right: 8px; }
        table { width: 100%; border-collapse: collapse; font-size: 12px; }
        thead tr { background: #F3F4F6; text-align: left; }
        thead th { padding: 8px 12px; font-size: 11px; text-transform: uppercase; color: #4B5563; }
        .footer { margin-top: 24px; font-size: 11px; color: #6B7280; }
      </style></head><body>
      <h1>Syllabus Alignment Report</h1>
      <div class="meta">
        <span class="badge">${escapeHtml(healthLabel)}</span>
        <span>${courseOutcomes.length} COs · ${weeklyTopics.length} weeks · ${escapeHtml(sylFindingsLine(result))}</span>
      </div>
      <div class="meta">Generated ${escapeHtml(date)} by FacultyMind ShadSync OBE Engine</div>

      <h2>Alignment findings</h2>
      ${gapsHtml}

      <h2>Course Outcomes</h2>
      <table>
        <thead><tr><th>CO</th><th>Statement</th><th style="text-align:center;">Status</th></tr></thead>
        <tbody>${coRows}</tbody>
      </table>

      <h2>Unit / Topic Mapping</h2>
      <table>
        <thead><tr><th>Unit</th><th>Topics</th><th style="text-align:center;">Bloom's Level</th><th>Suggested Verbs</th></tr></thead>
        <tbody>${weekRows}</tbody>
      </table>

      <div class="footer">FacultyMind — Outcome-Based Education Alignment Engine</div>
    </body></html>`;
  }

  // ── Knowledge Base handlers ──────────────────────────────────────────────

  // Pending parsed records from the last import (before professor accepts/rejects)
  let kbPendingRecords = []; // [{ ...parsedQuestion, _accepted: bool }]

  function setupKbHandlers() {
    const kbFileInput = document.getElementById('kb-file-input');

    // Live progress listener — updates the progress bar as images are processed
    if (window.api && window.api.cloKb && window.api.cloKb.onProgress) {
      window.api.cloKb.onProgress((data) => {
        const progressEl = document.getElementById('kb-import-progress');
        if (!progressEl) return;
        const pct = data.total > 0 ? Math.round((data.current / data.total) * 100) : 0;
        const bar = `<div style="background:var(--bg-input);border-radius:4px;height:6px;margin:6px 0;">
          <div style="background:#10B981;height:6px;border-radius:4px;width:${pct}%;transition:width .3s;"></div>
        </div>`;
        const where = data.units > 1 && data.label ? ` (${escapeHtml(data.label)} of ${data.units})` : '';
        progressEl.innerHTML = `${bar}Processing file ${data.index + 1} of ${data.total}${where} — ${data.current} done${data.questionsFound > 0 ? ` (${data.questionsFound} CLO${data.questionsFound === 1 ? '' : 's'} found)` : ''}${data.error ? ` ${I('alert', 'Warning')}${escapeHtml(data.error)}` : ''}`;
        progressEl.classList.remove('hidden');
      });
    }

    if (kbFileInput) {
      kbFileInput.addEventListener('change', (e) => {
        kbFileInput._pendingFiles = Array.from(e.target.files || []);
        updateDropZoneLabel(kbFileInput._pendingFiles.length);
      });
    }

    // Parse & Import button + Scan Folder button + Verify All + Delete All
    document.addEventListener('click', async (e) => {
      if (e.target && e.target.id === 'btn-kb-import') {
        await handleKbImport();
      }
      if (e.target && e.target.id === 'btn-kb-scan-folder') {
        await handleKbScanFolder();
      }
      if (e.target && e.target.id === 'btn-kb-accept-all') {
        kbPendingRecords.forEach(r => { r._accepted = true; });
        renderKbReviewList();
      }
      if (e.target && e.target.id === 'btn-kb-save-accepted') {
        await handleKbSaveAccepted();
      }
      if (e.target && e.target.id === 'btn-kb-verify-all') {
        await handleKbVerifyAll();
      }
      if (e.target && e.target.id === 'btn-kb-delete-all') {
        await handleKbDeleteAll();
      }
    });

    // Course filter change
    document.addEventListener('change', (e) => {
      if (e.target && e.target.id === 'kb-filter-course') {
        loadKbRecords(e.target.value || undefined);
      }
    });
  }

  function updateDropZoneLabel(count) {
    const btn = document.getElementById('btn-kb-select');
    if (!btn) return;
    btn.innerHTML = count > 0
      ? `${I('file-text')}${Number(count)} file${count === 1 ? '' : 's'} selected (click to change)`
      : `${I('upload')}Select question paper (PDF, DOCX or images)`;
  }

  async function handleKbImport() {
    const kbFileInput = document.getElementById('kb-file-input');
    const courseCodeEl = document.getElementById('kb-course-input');   // KB-COURSE: was 'kb-course-code' (no such element) → every import saved as UNKNOWN
    const progressEl = document.getElementById('kb-import-progress');
    const importBtn = document.getElementById('btn-kb-import');

    const files = (kbFileInput && kbFileInput._pendingFiles) || (kbFileInput && kbFileInput.files ? Array.from(kbFileInput.files) : []);
    if (!files || files.length === 0) {
      toast('Please select a question paper (PDF, DOCX or image) first.');
      return;
    }

    const courseCode = (courseCodeEl && courseCodeEl.value.trim()) || 'UNKNOWN';

    if (importBtn) { importBtn.disabled = true; importBtn.textContent = 'Parsing…'; }
    if (progressEl) { progressEl.classList.remove('hidden'); progressEl.textContent = 'Preparing files…'; }

    try {
      // Read all files as ArrayBuffers (KB-PDF: PDFs and DOCX go through the same call)
      const imageBuffers = [];
      const mimeTypes = [];
      const fileNames = [];
      for (const file of files) {
        const buf = await file.arrayBuffer();
        imageBuffers.push(buf);
        mimeTypes.push(file.type || '');
        fileNames.push(file.name || '');
      }

      if (progressEl) progressEl.textContent = `Reading ${files.length} file${files.length === 1 ? '' : 's'} and parsing the questions with AI…`;

      const res = await window.api.cloKb.importImages(imageBuffers, mimeTypes, courseCode, fileNames);
      if (!res.ok) throw new Error(res.error || 'Import failed');

      // Flatten all parsed questions from all images
      kbPendingRecords = [];
      for (const imgResult of (res.results || [])) {
        if (!imgResult.ok) {
          console.warn(`[KB] Image ${imgResult.index} failed:`, imgResult.error);
          continue;
        }
        const questions = (imgResult.parsed && imgResult.parsed.parsed_questions) || [];
        questions.forEach(q => {
          kbPendingRecords.push({ ...q, course_code: courseCode, _accepted: true });
        });
      }

      if (kbPendingRecords.length === 0) {
        const firstErr = (res.results || []).find(r => !r.ok && r.error);
        if (progressEl) progressEl.textContent = 'No questions could be parsed from the files.' + (firstErr ? ` (${firstErr.error})` : '');
        return;
      }

      // Build per-file status summary
      const statusLines = (res.results || []).map((imgResult, i) => {
        const name = fileNames[i] || `File ${i + 1}`;
        const parsed = imgResult.ok ? ((imgResult.parsed && imgResult.parsed.parsed_questions) || []).length : 0;
        const pages = imgResult.pages > 1 ? ` (${imgResult.pages} pages)` : '';
        if (!imgResult.ok) return `<span style="color:#EF4444;">${I('x', 'Failed')}${escapeHtml(name)} — failed: ${escapeHtml(imgResult.error || 'unknown error')}</span>`;
        if (parsed === 0)  return `<span style="color:#F59E0B;">${I('alert', 'Warning')}${escapeHtml(name)}${pages} — no CLO questions found</span>`;
        return `<span style="color:#10B981;">${I('check', 'Done')}${escapeHtml(name)}${pages} — ${parsed} question${parsed === 1 ? '' : 's'}</span>`;
      }).join('<br/>');

      if (progressEl) {
        progressEl.innerHTML = `Parsed <strong>${kbPendingRecords.length}</strong> question${kbPendingRecords.length === 1 ? '' : 's'} — review below.<br/><br/><details style="margin-top:6px;"><summary style="cursor:pointer;font-size:12px;color:var(--text-dim);">Per-file status</summary><div style="margin-top:6px;font-size:12px;line-height:1.8;">${statusLines}</div></details>`;
      }

      const reviewSection = document.getElementById('kb-review-section');
      if (reviewSection) reviewSection.classList.remove('hidden');
      renderKbReviewList();

    } catch (err) {
      if (progressEl) progressEl.textContent = 'Error: ' + err.message;
      toast('Import failed: ' + err.message, 'error', 6000);
    } finally {
      if (importBtn) { importBtn.disabled = false; importBtn.innerHTML = I('search') + 'Parse and import selected'; }
    }
  }

  async function handleKbScanFolder() {
    const courseCodeEl = document.getElementById('kb-course-input');   // KB-COURSE
    const progressEl   = document.getElementById('kb-import-progress');
    const scanBtn      = document.getElementById('btn-kb-scan-folder');
    const importBtn    = document.getElementById('btn-kb-import');

    const courseCode = (courseCodeEl && courseCodeEl.value.trim()) || 'UNKNOWN';

    if (scanBtn)  { scanBtn.disabled  = true;  scanBtn.textContent  = 'Scanning…'; }
    if (importBtn){ importBtn.disabled = true; }
    if (progressEl){ progressEl.classList.remove('hidden'); progressEl.textContent = 'Opening folder picker…'; }

    try {
      // Step 1: Let user pick a folder — main process reads all images from it
      const scanRes = await window.api.cloKb.scanFolder();

      if (scanRes.canceled) {
        if (progressEl) progressEl.classList.add('hidden');
        return;
      }
      if (!scanRes.ok) throw new Error(scanRes.error);

      const { files, folderPath, count } = scanRes;
      if (progressEl) progressEl.textContent = `Found ${count} file${count === 1 ? '' : 's'} in folder. Reading them and parsing the questions with AI…`;

      // Step 2: Send buffers to the same import pipeline
      // files: [{ name, buffer: number[], mimeType }]
      const imageBuffers = files.map(f => new Uint8Array(f.buffer).buffer);
      const mimeTypes    = files.map(f => f.mimeType);
      const fileNames    = files.map(f => f.name);

      const res = await window.api.cloKb.importImages(imageBuffers, mimeTypes, courseCode, fileNames);
      if (!res.ok) throw new Error(res.error || 'Import failed');

      // Flatten parsed questions
      kbPendingRecords = [];
      for (const imgResult of (res.results || [])) {
        if (!imgResult.ok) {
          console.warn(`[KB] Image ${imgResult.index} (${files[imgResult.index]?.name}) failed:`, imgResult.error);
          continue;
        }
        const questions = (imgResult.parsed && imgResult.parsed.parsed_questions) || [];
        questions.forEach(q => {
          kbPendingRecords.push({ ...q, course_code: courseCode, _accepted: true });
        });
      }

      if (kbPendingRecords.length === 0) {
        if (progressEl) progressEl.textContent = `Scanned ${count} file${count === 1 ? '' : 's'} but no CLO questions could be parsed. Check that they contain exam questions with CLO annotations.`;
        return;
      }

      // Build per-image status summary
      const statusLines = (res.results || []).map((imgResult, i) => {
        const name = files[i]?.name || `File ${i + 1}`;
        const parsed = imgResult.ok ? ((imgResult.parsed && imgResult.parsed.parsed_questions) || []).length : 0;
        if (!imgResult.ok) return `<span style="color:#EF4444;">${I('x', 'Failed')}${escapeHtml(name)} — failed: ${escapeHtml(imgResult.error || 'unknown error')}</span>`;
        if (parsed === 0)  return `<span style="color:#F59E0B;">${I('alert', 'Warning')}${escapeHtml(name)} — no CLO questions found</span>`;
        return `<span style="color:#10B981;">${I('check', 'Done')}${escapeHtml(name)} — ${parsed} question${parsed === 1 ? '' : 's'} extracted</span>`;
      }).join('<br/>');

      if (progressEl) {
        progressEl.innerHTML = `${I('check')}Parsed <strong>${kbPendingRecords.length}</strong> question${kbPendingRecords.length === 1 ? '' : 's'} from <strong>${count}</strong> file${count === 1 ? '' : 's'} in "<strong>${escapeHtml(folderPath.split('\\').pop() || folderPath)}</strong>". Review below.<br/><br/><details style="margin-top:6px;"><summary style="cursor:pointer;font-size:12px;color:var(--text-dim);">Per-file status</summary><div style="margin-top:6px;font-size:12px;line-height:1.8;">${statusLines}</div></details>`;
      }

      const reviewSection = document.getElementById('kb-review-section');
      if (reviewSection) reviewSection.classList.remove('hidden');
      renderKbReviewList();

    } catch (err) {
      if (progressEl) progressEl.textContent = 'Error: ' + err.message;
      toast('Folder scan failed: ' + err.message, 'error', 6000);
    } finally {
      if (scanBtn)  { scanBtn.disabled  = false; scanBtn.innerHTML  = I('folder') + 'Scan folder'; }
      if (importBtn){ importBtn.disabled = false; }
    }
  }

  function renderKbReviewList() {    const list = document.getElementById('kb-review-list');
    if (!list) return;

    if (kbPendingRecords.length === 0) {
      list.innerHTML = '<p style="font-size:13px; color:var(--text-dim);">No records to review.</p>';
      return;
    }

    const rows = kbPendingRecords.map((r, i) => {
      const bloomColor = getBloomColor(r.bloom_level || '');
      const accepted = r._accepted !== false;
      const verbs = Array.isArray(r.action_verbs) ? r.action_verbs.join(', ') : (r.action_verbs || '');
      const confidence = r.confidence != null ? Math.round(r.confidence * 100) + '%' : '—';

      return `<div data-kb-idx="${i}" style="display:flex; align-items:flex-start; gap:10px; padding:10px 12px;
               border:1px solid var(--border); border-radius:8px; margin-bottom:8px;
               background:${accepted ? 'var(--bg-input)' : 'rgba(239,68,68,0.05)'};
               opacity:${accepted ? '1' : '0.6'};">
        <input type="checkbox" class="kb-accept-check" data-idx="${i}"
          ${accepted ? 'checked' : ''} style="margin:3px 0 0; cursor:pointer; width:16px; height:16px; flex:0 0 auto; padding:0;" />
        <div style="flex:1; min-width:0;">
          <div style="font-size:13px; color:var(--text); margin-bottom:4px; overflow-wrap:anywhere;">
            ${escapeHtml(r.question_text || '')}
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; font-size:11px;">
            ${r.clo_code ? `<span style="padding:2px 8px; border-radius:10px; background:var(--bg-active); color:#fff;">${escapeHtml(r.clo_code)}</span>` : ''}
            ${r.bloom_level ? `<span style="padding:2px 8px; border-radius:10px; background:${bloomColor}; color:#fff;">${escapeHtml(r.bloom_level)} ${escapeHtml(r.bloom_name || '')}</span>` : ''}
            ${verbs ? `<span style="color:var(--text-dim);">verbs: ${escapeHtml(verbs)}</span>` : ''}
            <span style="color:var(--text-dim);">confidence: ${confidence}</span>
          </div>
        </div>
      </div>`;
    }).join('');

    list.innerHTML = rows;

    // Wire checkboxes
    list.querySelectorAll('.kb-accept-check').forEach(cb => {
      cb.addEventListener('change', (e) => {
        const idx = parseInt(e.target.dataset.idx, 10);
        if (!isNaN(idx) && kbPendingRecords[idx]) {
          kbPendingRecords[idx]._accepted = e.target.checked;
          renderKbReviewList();
        }
      });
    });
  }

  async function handleKbVerifyAll() {
    const btn = document.getElementById('btn-kb-verify-all');
    const courseCode = (document.getElementById('kb-filter-course') || {}).value || undefined;
    if (btn) { btn.disabled = true; btn.textContent = 'Verifying…'; }
    try {
      const res = await window.api.cloKb.verifyAll(courseCode);
      if (!res.ok) throw new Error(res.error);
      await loadKbStats();
      await loadKbRecords(courseCode);
      if (window.api && window.api.notify) {
        window.api.notify.send('All verified', `${res.count} records marked as verified`, true);
      }
    } catch (e) {
      toast('Verify all failed: ' + e.message, 'error', 6000);
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = I('check') + 'Verify all'; }
    }
  }

  async function handleKbDeleteAll() {
    const courseCode = (document.getElementById('kb-filter-course') || {}).value || undefined;
    const label = courseCode ? `all records for ${courseCode}` : 'the entire knowledge base';
    if (!confirm(`This will permanently delete ${label}. Are you sure?`)) return;
    const btn = document.getElementById('btn-kb-delete-all');
    if (btn) { btn.disabled = true; btn.textContent = 'Deleting…'; }
    try {
      const res = await window.api.cloKb.deleteAll(courseCode);
      if (!res.ok) throw new Error(res.error);
      await loadKbStats();
      await loadKbRecords();
    } catch (e) {
      toast('Delete all failed: ' + e.message, 'error', 6000);
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = I('trash') + 'Clear all'; }
    }
  }

  async function handleKbSaveAccepted() {
    const saveBtn = document.getElementById('btn-kb-save-accepted');
    const courseCodeEl = document.getElementById('kb-course-input');   // KB-COURSE
    const courseCode = (courseCodeEl && courseCodeEl.value.trim()) || 'UNKNOWN';

    const accepted = kbPendingRecords.filter(r => r._accepted !== false);
    if (accepted.length === 0) {
      toast('No records accepted. Check at least one record to save.');
      return;
    }

    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving…'; }

    try {
      const toSave = accepted.map(r => ({
        course_code:   courseCode,
        question_text: r.question_text || '',
        clo_code:      r.clo_code || '',
        bloom_level:   r.bloom_level || '',
        bloom_name:    r.bloom_name || '',
        action_verbs:  Array.isArray(r.action_verbs) ? r.action_verbs : [],
        source:        'ocr_import',
      }));

      const res = await window.api.cloKb.saveBatch(toSave, courseCode);
      if (!res.ok) throw new Error(res.error || 'Save failed');

      // Clear pending state
      kbPendingRecords = [];
      const reviewSection = document.getElementById('kb-review-section');
      if (reviewSection) reviewSection.classList.add('hidden');
      const progressEl = document.getElementById('kb-import-progress');
      if (progressEl) progressEl.textContent = `Saved ${toSave.length} record${toSave.length === 1 ? '' : 's'} to the knowledge base.`;

      // Refresh stats and records list
      await loadKbStats();
      await loadKbRecords();

      // Desktop notification — training complete
      if (window.api && window.api.notify) {
        window.api.notify.send(
          'Knowledge base updated',
          `${toSave.length} question${toSave.length === 1 ? '' : 's'} added to CLO Knowledge Base for ${courseCode}`,
          true
        );
      }

    } catch (err) {
      toast('Save failed: ' + err.message, 'error', 6000);
    } finally {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = I('save') + 'Save accepted to knowledge base'; }
    }
  }

  async function loadKbStats() {
    if (!window.api || !window.api.cloKb) return;
    try {
      const res = await window.api.cloKb.stats();
      if (!res.ok) return;
      const s = res.stats;
      const totalEl    = document.getElementById('kb-stat-total');
      const verifiedEl = document.getElementById('kb-stat-verified');
      const coursesEl  = document.getElementById('kb-stat-courses');
      if (totalEl)    totalEl.textContent    = `${s.total} record${s.total === 1 ? '' : 's'}`;
      if (verifiedEl) verifiedEl.textContent = `${s.verified} verified`;
      if (coursesEl)  coursesEl.textContent  = `${Object.keys(s.byCourse || {}).length} course${Object.keys(s.byCourse || {}).length === 1 ? '' : 's'}`;
    } catch (_) {}
  }

  async function loadKbRecords(courseCodeFilter) {
    if (!window.api || !window.api.cloKb) return;
    try {
      const res = await window.api.cloKb.get(courseCodeFilter || undefined);
      if (!res.ok) return;
      const records = res.data || [];

      // Update course filter dropdown
      const filterSel = document.getElementById('kb-filter-course');
      if (filterSel) {
        const courses = [...new Set(records.map(r => r.course_code))].sort();
        const currentVal = filterSel.value;
        filterSel.innerHTML = '<option value="">All courses</option>' +
          courses.map(c => `<option value="${escapeHtml(c)}" ${c === currentVal ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('');
      }

      renderKbRecordsList(records);
    } catch (_) {}
  }

  function renderKbRecordsList(records) {
    const list = document.getElementById('kb-records-list');
    if (!list) return;

    if (records.length === 0) {
      list.innerHTML = `<div style="padding:24px; text-align:center; color:var(--text-dim); font-size:13px;">
        No records yet. Import question papers (PDF, DOCX or images) to build the knowledge base.
      </div>`;
      return;
    }

    const rows = records.map(r => {
      const bloomColor = getBloomColor(r.bloom_level || '');
      const verbs = (() => {
        try { return JSON.parse(r.action_verbs || '[]').join(', '); } catch (_) { return ''; }
      })();
      const verifiedBadge = r.verified
        ? `<span style="padding:2px 8px; border-radius:10px; background:#10B981; color:#fff; font-size:10px; font-weight:700;">Verified</span>`
        : `<span style="padding:2px 8px; border-radius:10px; background:#F59E0B; color:#fff; font-size:10px; font-weight:700;">Unverified</span>`;

      return `<div data-kb-id="${r.id}" style="display:flex; align-items:flex-start; gap:10px; padding:10px 12px;
               border:1px solid var(--border); border-radius:8px; margin-bottom:8px;
               background:var(--bg-input);">
        <div style="flex:1; min-width:0;">
          <div style="font-size:13px; color:var(--text); margin-bottom:6px; word-break:break-word;">
            ${escapeHtml(r.question_text || '')}
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; font-size:11px; align-items:center;">
            <span style="padding:2px 8px; border-radius:10px; background:var(--bg-active); color:#fff;">${escapeHtml(r.course_code)}</span>
            ${r.clo_code ? `<span style="padding:2px 8px; border-radius:10px; border:1px solid var(--border); color:var(--text);">${escapeHtml(r.clo_code)}</span>` : ''}
            ${r.bloom_level ? `<span style="padding:2px 8px; border-radius:10px; background:${bloomColor}; color:#fff;">${escapeHtml(r.bloom_level)} ${escapeHtml(r.bloom_name || '')}</span>` : ''}
            ${verbs ? `<span style="color:var(--text-dim);">verbs: ${escapeHtml(verbs)}</span>` : ''}
            ${verifiedBadge}
          </div>
        </div>
        <div style="display:flex; flex-direction:column; gap:6px; flex-shrink:0;">
          <button class="btn-kb-toggle-verify btn-ghost small" data-id="${r.id}" data-verified="${r.verified}"
            style="font-size:11px; padding:3px 8px;">
            ${r.verified ? 'Unverify' : 'Verify'}
          </button>
          <button class="btn-kb-delete btn-ghost small" data-id="${r.id}"
            style="font-size:11px; padding:3px 8px; color:var(--danger, #ef4444);">
            Delete
          </button>
        </div>
      </div>`;
    }).join('');

    list.innerHTML = rows;

    // Wire verify/unverify buttons
    list.querySelectorAll('.btn-kb-toggle-verify').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const id = parseInt(e.target.dataset.id, 10);
        const isVerified = e.target.dataset.verified === '1';
        try {
          if (isVerified) {
            await window.api.cloKb.unverify(id);
          } else {
            await window.api.cloKb.verify(id);
          }
          const filterSel = document.getElementById('kb-filter-course');
          await loadKbStats();
          await loadKbRecords(filterSel ? filterSel.value || undefined : undefined);
        } catch (err) {
          toast('Failed to update record: ' + err.message, 'error', 6000);
        }
      });
    });

    // Wire delete buttons
    list.querySelectorAll('.btn-kb-delete').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const id = parseInt(e.target.dataset.id, 10);
        if (!confirm('Delete this knowledge base record?')) return;
        try {
          await window.api.cloKb.delete(id);
          const filterSel = document.getElementById('kb-filter-course');
          await loadKbStats();
          await loadKbRecords(filterSel ? filterSel.value || undefined : undefined);
        } catch (err) {
          toast('Failed to delete record: ' + err.message, 'error', 6000);
        }
      });
    });
  }

  // ── OCR progress listener ────────────────────────────────────────────────

  function setupOcrProgressListener() {
    if (!window.api || !window.api.blooms || !window.api.blooms.onOcrProgress) return;

    window.api.blooms.onOcrProgress((data) => {
      const loadingText = document.getElementById('blooms-loading-text');
      if (loadingText && data && data.page) {
        const totalStr = data.total && data.total !== '?' ? ` of ${data.total}` : '';
        loadingText.textContent = `OCR: extracting page ${data.page}${totalStr}…`;
      }
    });
  }

  // ── HTML safety helper ────────────────────────────────────────────────────

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    let str;
    if (Array.isArray(value)) {
      str = value.map(v => (v == null ? '' : String(v))).join(', ');
    } else if (typeof value === 'object') {
      try { str = JSON.stringify(value); } catch (_) { str = String(value); }
    } else {
      str = String(value);
    }
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ── Bloom's level color map ──────────────────────────────────────────────

  function getBloomColor(level) {
    const map = {
      'C1': '#94A3B8', // Gray   — Remember
      'C2': '#38BDF8', // Blue   — Understand
      'C3': '#2563EB', // Indigo — Apply
      'C4': '#8B5CF6', // Purple — Analyze
      'C5': '#D946EF', // Fuchsia — Evaluate
      'C6': '#F43F5E', // Rose   — Create
    };
    return map[level] || '#0D9488';
  }

  // ── Shadow Editor ─────────────────────────────────────────────────────────
  // Interactive verb-badge view. Replaces the table when the professor clicks
  // "Shadow Edit". Each question row shows the full text with the detected
  // action verb wrapped in a color-coded badge. Clicking the badge opens a
  // micro-dropdown to change the Bloom's level. Changes are saved to the KB
  // and the badge color updates instantly.

  let _shadowActiveRowId   = null;
  let _shadowActiveVerb    = null;
  let _shadowMappings      = [];   // live copy of clo_mappings for this result

  /**
   * Inject the shadow editor view into the CLO result container.
   * Called when the professor clicks "Shadow Edit".
   */
  function renderShadowEditor(container, mappings) {
    _shadowMappings = mappings.map(m => ({ ...m })); // deep-ish copy

    const BLOOM_NAMES = {
      C1: 'Remember', C2: 'Understand', C3: 'Apply',
      C4: 'Analyze',  C5: 'Evaluate',   C6: 'Create',
    };

    // Confidence → badge class
    function badgeClass(m) {
      if (m.confidence === 'rejected') return 'se-badge-red';
      if (m.confidence === 'low')      return 'se-badge-red';
      if (m.confidence === 'medium')   return 'se-badge-amber';
      return 'se-badge-green';
    }

    // Build question rows
    const rows = _shadowMappings.map(m => {
      const verb      = (m.detected_verbs && m.detected_verbs[0]) || '—';
      const levelText = m.bloom_level ? `${m.bloom_level} ${BLOOM_NAMES[m.bloom_level] || ''}` : noLevelText(m);
      const cls       = badgeClass(m);
      const safeId    = escapeHtml(m.row_key || m.clo_code);   // the table's row key (BLOOM-ROWS)
      const safeVerb  = escapeHtml(verb);
      const safeText  = escapeHtml(m.clo_text || '');
      const tooltip   = m.confidence === 'rejected'
        ? (m.alignment_note || 'Rejected — non-cognitive or non-measurable')
        : m.justification || '';

      // Highlight the verb inside the question text (case-insensitive, first occurrence)
      let displayText = safeText;
      if (verb && verb !== '—') {
        const re = new RegExp(`\\b(${verb.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`, 'i');
        displayText = safeText.replace(re, `<span class="se-verb-highlight">$1</span>`);
      }

      return `
        <div class="se-question-row" data-id="${safeId}">
          <div class="se-question-body">
            <span class="se-q-id">${safeId}</span>
            <span class="se-q-text">${displayText}</span>
          </div>
          <div class="se-question-meta">
            <button class="se-verb-badge ${cls}"
              data-id="${safeId}" data-verb="${safeVerb}"
              title="${escapeHtml(tooltip)}"
              data-action="shadow-popover">
              ${safeVerb}
            </button>
            <span class="se-level-label" id="se-level-${safeId}">${levelText}</span>
            <span class="se-dot-indicator ${cls}" title="${escapeHtml(tooltip)}">●</span>
          </div>
        </div>`;
    }).join('');

    // Tier popover (shared, repositioned on each click)
    const popoverHtml = `
      <div id="se-tier-popover" class="se-tier-popover hidden">
        <div class="se-popover-header">Select Bloom's Level</div>
        <ul class="se-tier-list">
          ${['C1','C2','C3','C4','C5','C6'].map(lvl => `
            <li class="se-tier-item" data-action="shadow-tier" data-arg="${lvl}">
              <span class="se-tier-dot" style="background:${getBloomColor(lvl)};"></span>
              <span class="se-tier-code">${lvl}</span>
              <span class="se-tier-name">${BLOOM_NAMES[lvl]}</span>
            </li>`).join('')}
        </ul>
      </div>`;

    // Inject CSS once
    if (!document.getElementById('se-styles')) {
      const style = document.createElement('style');
      style.id = 'se-styles';
      style.textContent = `
        .se-question-row {
          display: flex; justify-content: space-between; align-items: flex-start;
          padding: 12px 16px; border-bottom: 1px solid var(--border);
          background: rgba(255,255,255,0.04); transition: background .15s;
          gap: 12px;
        }
        .se-question-row:hover { background: rgba(255,255,255,0.08); }
        .se-question-body { flex: 1; font-size: 13px; line-height: 1.6; color: var(--text); }
        .se-q-id { font-weight: 700; color: var(--text-dim); margin-right: 8px; font-size: 12px; white-space: nowrap; }
        .se-q-text { }
        .se-verb-highlight { background: rgba(255,200,0,0.18); border-radius: 2px; padding: 0 2px; }
        .se-question-meta { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
        .se-verb-badge {
          font-weight: 700; font-size: 11px; text-transform: lowercase;
          padding: 3px 9px; border-radius: 5px; cursor: pointer;
          border: 1px solid transparent; transition: all .15s; white-space: nowrap;
        }
        .se-badge-green { background: #e2f4e8; color: #117332; border-color: #a3dfb8; }
        .se-badge-amber { background: #fff1cc; color: #8a6d3b; border-color: #ffd166; }
        .se-badge-red   { background: #fce8e6; color: #c53929; border-color: #f7a8a0; }
        .se-verb-badge:hover { filter: brightness(0.92); transform: scale(1.04); }
        .se-level-label { font-size: 11px; color: var(--text-dim); white-space: nowrap; }
        .se-dot-indicator { font-size: 10px; }
        .se-dot-indicator.se-badge-green { color: #117332; }
        .se-dot-indicator.se-badge-amber { color: #8a6d3b; }
        .se-dot-indicator.se-badge-red   { color: #c53929; }
        .se-tier-popover {
          position: fixed; background: #fff; border: 1px solid #111;
          box-shadow: 0 6px 20px rgba(0,0,0,.15); border-radius: 8px;
          z-index: 9999; width: 190px; overflow: hidden;
        }
        .se-tier-popover.hidden { display: none; }
        .se-popover-header {
          padding: 8px 12px; font-size: 11px; font-weight: 700;
          text-transform: uppercase; color: #666; border-bottom: 1px solid #eee;
          background: #fafafa;
        }
        .se-tier-list { list-style: none; margin: 0; padding: 4px 0; }
        .se-tier-item {
          display: flex; align-items: center; gap: 8px;
          padding: 7px 12px; cursor: pointer; font-size: 13px;
          transition: background .1s;
        }
        .se-tier-item:hover { background: #f3f4f6; }
        .se-tier-dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
        .se-tier-code { font-weight: 700; font-size: 12px; color: #333; width: 24px; }
        .se-tier-name { color: #555; }
      `;
      document.head.appendChild(style);
    }

    container.innerHTML = `
      <div class="se-head" style="margin-bottom:12px; display:flex; align-items:center; gap:10px;">
        <span style="font-size:13px; font-weight:600; color:var(--text-dim);">
          ${I('pencil')}Shadow Edit: click any verb badge to change its Bloom's level
        </span>
        <button data-action="shadow-close" class="btn-ghost small">${I('x')}Close Shadow Edit</button>
      </div>
      <div class="se-document-stream">${rows}</div>
      ${popoverHtml}`;

    // Close popover on outside click
    document.addEventListener('click', _shadowOutsideClick, { capture: true });
  }

  function _shadowOutsideClick(e) {
    const popover = document.getElementById('se-tier-popover');
    if (popover && !popover.contains(e.target) && !e.target.classList.contains('se-verb-badge')) {
      popover.classList.add('hidden');
    }
  }

  function _shadowOpenPopover(event, rowId, rootVerb) {
    event.stopPropagation();
    _shadowActiveRowId = rowId;
    _shadowActiveVerb  = rootVerb;

    const popover = document.getElementById('se-tier-popover');
    if (!popover) return;

    // Position near the badge
    const rect = event.target.getBoundingClientRect();
    const top  = Math.min(rect.bottom + 6, window.innerHeight - 260);
    const left = Math.min(rect.left, window.innerWidth - 200);
    popover.style.top  = `${top}px`;
    popover.style.left = `${left}px`;
    popover.classList.remove('hidden');
  }

  async function _shadowSelectTier(targetLevel) {
    if (!_shadowActiveRowId || !_shadowActiveVerb) return;

    const popover = document.getElementById('se-tier-popover');
    if (popover) popover.classList.add('hidden');

    const BLOOM_NAMES = {
      C1: 'Remember', C2: 'Understand', C3: 'Apply',
      C4: 'Analyze',  C5: 'Evaluate',   C6: 'Create',
    };

    // ── Poison prevention check ───────────────────────────────────────────
    if (window.api && window.api.cloKb && window.api.cloKb.checkConflict) {
      try {
        const res = await window.api.cloKb.checkConflict(_shadowActiveVerb, targetLevel);
        if (res && res.warning) {
          const proceed = confirm(`${res.warning}\n\nProceed with this custom override?`);
          if (!proceed) return;
        }
      } catch (_) {}
    }

    // ── Update DOM instantly ──────────────────────────────────────────────
    const badge = document.querySelector(`.se-verb-badge[data-id="${_shadowActiveRowId}"]`);
    const dot   = document.querySelector(`.se-question-row[data-id="${_shadowActiveRowId}"] .se-dot-indicator`);
    const label = document.getElementById(`se-level-${_shadowActiveRowId}`);

    if (badge) {
      badge.className = 'se-verb-badge se-badge-green';
    }
    if (dot) {
      dot.className = 'se-dot-indicator se-badge-green';
    }
    if (label) {
      label.textContent = `${targetLevel} ${BLOOM_NAMES[targetLevel]}`;
    }

    // ── Update in-memory state ────────────────────────────────────────────
    const mapping = _shadowMappings.find(m => (m.row_key || m.clo_code) === _shadowActiveRowId);
    if (mapping) {
      mapping.bloom_level = targetLevel;
      mapping.bloom_name  = BLOOM_NAMES[targetLevel];
      mapping.confidence  = 'high'; // professor confirmed
    }
    // Also sync to cloEditState so export picks up the change
    if (!cloEditState[_shadowActiveRowId]) cloEditState[_shadowActiveRowId] = {};
    cloEditState[_shadowActiveRowId].bloom_level = targetLevel;
    cloEditState[_shadowActiveRowId].bloom_name  = BLOOM_NAMES[targetLevel];
    cloEditState[_shadowActiveRowId].confirmed   = true;
    // D8: a Shadow Edit correction is saved to the analysis like a table edit (it never was)
    scheduleAnalysisSave();

    // ── Save to KB (fire-and-forget) ──────────────────────────────────────
    if (window.api && window.api.cloKb && window.api.cloKb.saveBatch) {
      const questionText = mapping ? (mapping.clo_text || '') : '';
      window.api.cloKb.saveBatch([{
        question_text: questionText,
        root_verb:     _shadowActiveVerb,
        bloom_level:   targetLevel,
        bloom_name:    BLOOM_NAMES[targetLevel],
        action_verbs:  [_shadowActiveVerb],
        source:        'teacher_override',
        course_code:   cloLastCourseCode || 'UNKNOWN',
      }], cloLastCourseCode || 'UNKNOWN').catch(() => {});
    }
  }

  function _shadowClose() {
    // Re-render the table view with the current (possibly edited) state
    const resultDiv = document.getElementById('blooms-clo-result');
    if (resultDiv && cloLastResult) {
      // The table again, with every edit so far (Shadow Edit's are in cloEditState). D8: it keeps the saved
      // analysis it belongs to; without the id, every later edit stopped being saved.
      renderCloMappingResult(buildEditedResult(), resultDiv, cloCurrentAnalysisId);
    }
    document.removeEventListener('click', _shadowOutsideClick, { capture: true });
  }

  // Shadow editor methods for the data-action handlers in js/actions.js
  const _shadowPublic = { _shadowOpenPopover, _shadowSelectTier, _shadowClose };

  // For tests/unit/blooms-ui-*.test.js, which run this file in a small fake DOM
  const _testing = {
    sylGapInfo, sylOutcomeStatus, sylFindingsLine, sylHealth,
    renderSyllabusResult, buildSyllabusMarkdown, buildSyllabusHtml,
    renderCloMappingResult, wireCloEditHandlers, buildEditedResult, getCurrentCloMappings,
    buildCloMarkdown, buildCloHtml, renderShadowEditor, renderPlan,
    wireCloExportHandlers, wireSyllabusExportHandlers,
  };

  return { init, ..._shadowPublic, _testing };})();

// Auto-init when the Bloom's nav item is clicked
document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => {
    if (item.dataset.view === 'blooms') BloomsModule.init();
  });
});
