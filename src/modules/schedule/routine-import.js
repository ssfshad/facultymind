'use strict';
/**
 * routine-import.js — the department class routine (the "Class Routine" Google Sheet, downloaded as
 * PDF, Excel or CSV) → one teacher's weekly timetable.
 *
 * The routine is one grid: a header row of time slots ("8:20-09:50", "09:50-11:20", …), a Day column
 * (one merged block per day), a Level-Term column (L1T1 … L4T3) and cells such as
 *   "ICE 2341 (403) DB"                        course (room) teacher initial
 *   "ICE 3144 (304) DB (09:00AM-01:00PM)"      … with its own time (a lab across several slots)
 *   "ICE 2341 (404) DB tutorial class"
 *   "ICE 435 (402) MAH/ICE 431 (402) MAH"      two courses in one cell
 * Excel keeps the grid (a merged cell says how many slots a lab spans). A PDF only has text with
 * positions, so the grid is rebuilt from x/y: columns from the header slots, rows from the
 * Level-Term (or Day) labels. Plain PDF text is useless here: empty cells vanish and every class
 * would land in the wrong slot.
 *
 * Nothing here touches student data; a routine holds course codes, rooms and teacher initials only.
 */

const path = require('path');

const DAY_WORDS = [['sun', 0], ['mon', 1], ['tue', 2], ['wed', 3], ['thu', 4], ['thr', 4], ['fri', 5], ['sat', 6]];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function dayIndexOf(text) {
  const t = String(text || '').trim().toLowerCase();
  if (!t) return null;
  for (const [w, i] of DAY_WORDS) if (t.startsWith(w)) return i;
  return null;
}

// "8:20-09:50", "09:50 - 11:20", "(08:30 AM-12:30 AM)", "(01:50 PM- 03:50PM)", "(08:45--12:45)", "1:30-3:30"
const MARK = '(?:am|pm|a\\.m\\.?|p\\.m\\.?)?';
const RANGE = new RegExp('(\\d{1,2})[:.](\\d{2})\\s*(' + MARK + ')\\s*(?:-|–|—|to)+\\s*(\\d{1,2})[:.](\\d{2})\\s*(' + MARK + ')', 'i');

function toMinutes(h, m, marker) {
  h = Number(h); m = Number(m);
  const mk = marker ? marker[0].toLowerCase() : '';
  if (mk === 'p' && h < 12) h += 12;
  else if (!mk && h >= 1 && h <= 7) h += 12;      // a class day runs 08:00–21:00: a bare "1:10" is 13:10
  return h * 60 + m;                               // "12:30 AM" on a routine means half past noon, so 12 stays 12
}

function hhmm(min) {
  return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
}

/** "09:50-11:20" → { start: 590, end: 680 } (minutes), or null. */
function parseRange(text) {
  const m = RANGE.exec(String(text || ''));
  if (!m) return null;
  const start = toMinutes(m[1], m[2], m[3]);
  const end = toMinutes(m[4], m[5], m[6]);
  if (!(end > start) || start < 6 * 60 || end > 23 * 60) return null;
  return { start, end };
}

// ─── One cell ────────────────────────────────────────────────────────────────

const COURSE = /\b([A-Za-z]{2,4})\s?-?(\d{3,4}[A-Za-z]?)\b/g;
const NOT_INITIAL = new Set(['AM', 'PM', 'TUTORIAL', 'CLASS', 'LAB', 'TO', 'AND', 'OR', 'THE', 'OF', 'CL']);

/**
 * "ICE 2341 (403) DB tutorial class" → [{ code: 'ICE2341', room: '403', initial: 'DB', kind: 'tutorial', start: null, end: null }]
 * A cell may hold two courses ("A (402) MAH/B (402) MAH") and its own time range.
 */
function parseCell(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return [];
  const hits = [];
  const re = new RegExp(COURSE.source, 'g');
  let m;
  while ((m = re.exec(t))) {
    // "08:30 AM" is not a course; a code needs letters that are not an am/pm marker
    if (/^(am|pm)$/i.test(m[1])) continue;
    // QA: inside an open bracket it is a room ("ICE 3144 (KT-304) DB", "(CL 304)"), not a course
    if (/\([^()]*$/.test(t.slice(0, m.index))) continue;
    hits.push({ idx: m.index, len: m[0].length, dept: m[1].toUpperCase(), num: m[2].toUpperCase() });
  }
  if (!hits.length) return [];
  const cellTutorial = /tutorial/i.test(t);
  const out = [];
  hits.forEach((hit, i) => {
    const seg = t.slice(hit.idx, i + 1 < hits.length ? hits[i + 1].idx : t.length);
    const rest = seg.slice(hit.len);
    const time = parseRange(rest);
    let room = '';
    for (const p of rest.matchAll(/\(([^()]*)\)/g)) {
      if (p[1].trim() && !/\d{1,2}[:.]\d{2}/.test(p[1])) { room = p[1].trim(); break; }
    }
    let initial = '';
    const stripped = rest.replace(/\([^()]*\)/g, ' ').replace(RANGE, ' ');
    for (const tok of stripped.split(/[\s/,;()]+/).filter(Boolean)) {
      const letters = tok.replace(/[^A-Za-z]/g, '');
      if (!letters) continue;
      if (/^[A-Z]{1,5}$/.test(letters) && !NOT_INITIAL.has(letters)) { initial = letters; break; }
      if (/^[a-z]/.test(tok) || letters.length > 5) break;   // "tutorial class", "Industrial Training": no initial here
    }
    const kind = (cellTutorial && (hits.length > 1 || /tutorial/i.test(seg))) ? 'tutorial'
      : (/\blab\b/i.test(seg) || /^CL/i.test(room)) ? 'lab' : 'class';
    out.push({ code: hit.dept + hit.num, room, initial, kind, start: time ? time.start : null, end: time ? time.end : null });
  });
  return out;
}

// ─── Grid → classes ──────────────────────────────────────────────────────────

function headerRow(rows) {
  return rows.findIndex(r => r.filter(c => parseRange(c)).length >= 3);
}

/**
 * rows: string[][] (header row included), merges: [{ r0, r1, c0, c1 }] (grid-relative).
 * ctx: { day, batch, warnings } — day carries over to the next page of a PDF.
 */
function gridClasses(rows, merges, ctx, hr) {
  if (hr == null) hr = headerRow(rows);
  if (hr < 0) return [];
  const header = rows[hr];
  const slots = header.map((c, i) => Object.assign({ i }, parseRange(c))).filter(s => s.start != null);
  let dayCol = header.findIndex(c => /^\s*days?\b/i.test(c));
  if (dayCol < 0) dayCol = 0;
  const batchCol = header.findIndex(c => /level|term|batch|section/i.test(c));
  const spanEnd = (r, c) => {
    const mg = merges.find(x => r >= x.r0 && r <= x.r1 && c >= x.c0 && c <= x.c1);
    return mg ? mg.c1 : c;
  };
  let day = ctx.day == null ? null : ctx.day;
  const out = [];
  for (let r = hr + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;
    const d = dayIndexOf(row[dayCol]);
    if (d !== null) day = d;
    const batch = batchCol >= 0 ? String(row[batchCol] || '').trim() : (ctx.batch || '');
    for (const s of slots) {
      const text = row[s.i];
      if (!text || !String(text).trim()) continue;
      const items = parseCell(text);
      if (!items.length) continue;
      if (day === null) { ctx.warnings.push(`Skipped "${String(text).trim()}": no day found for that row.`); continue; }
      const lastCol = spanEnd(r, s.i);
      let lastSlot = s;
      for (const x of slots) if (x.i <= lastCol && x.i > lastSlot.i) lastSlot = x;
      for (const it of items) {
        out.push({
          initial: it.initial,
          course_code: it.code,
          day_of_week: day,
          start_time: hhmm(it.start != null ? it.start : s.start),
          end_time: hhmm(it.end != null ? it.end : lastSlot.end),
          room: it.room,
          batch,
          kind: it.kind,
        });
      }
    }
  }
  ctx.day = day;
  return out;
}

// ─── Excel / CSV → grid ──────────────────────────────────────────────────────

function sheetsFromWorkbook(wb) {
  const XLSX = require('xlsx');
  const grids = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws || !ws['!ref']) continue;
    const range = XLSX.utils.decode_range(ws['!ref']);
    const rows = [];
    for (let r = range.s.r; r <= range.e.r; r++) {
      const row = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })];
        row.push(cell ? String(cell.w != null ? cell.w : (cell.v != null ? cell.v : '')) : '');
      }
      rows.push(row);
    }
    const merges = (ws['!merges'] || []).map(m => ({
      r0: m.s.r - range.s.r, r1: m.e.r - range.s.r, c0: m.s.c - range.s.c, c1: m.e.c - range.s.c,
    }));
    grids.push({ name, rows, merges });
  }
  return grids;
}

// ─── PDF → grid (text positions) ─────────────────────────────────────────────

async function pagesFromPdf(buffer) {
  let pdfjs;
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  } catch (e) {
    throw new Error('The PDF reader could not start (' + e.message + '). Download the routine as Excel (.xlsx) and import that instead.');
  }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, verbosity: 0 }).promise;
  const pages = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      const items = tc.items
        .filter(i => i.str && i.str.trim())
        .map(i => ({ s: i.str.replace(/\s+/g, ' ').trim(), x: i.transform[4], y: i.transform[5], w: i.width || 0, h: Math.abs(i.height || i.transform[3] || 0) }));
      const grid = gridFromItems(items);
      if (grid) pages.push(Object.assign({ name: 'page ' + n }, grid));
    }
  } finally {
    try { await doc.destroy(); } catch (_) {}
  }
  return pages;
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/** Positioned text items of one page → { rows, merges: [] }, or null when the page has no slot header. */
function gridFromItems(items) {
  const slotItems = items.filter(i => parseRange(i.s) && /^\d{1,2}[:.]\d{2}/.test(i.s));
  if (slotItems.length < 3) return null;
  // the header is the y shared by the most slot labels
  let header = [];
  for (const a of slotItems) {
    const tol = Math.max(a.h * 0.6, 1.5);
    const same = slotItems.filter(b => Math.abs(b.y - a.y) <= tol);
    if (same.length > header.length) header = same;
  }
  if (header.length < 3) return null;
  const headerY = median(header.map(i => i.y));
  const tolY = Math.max(median(header.map(i => i.h)) * 0.6, 1.5);
  const headerItems = items.filter(i => Math.abs(i.y - headerY) <= tolY).sort((a, b) => a.x - b.x);
  const cols = headerItems.map(i => ({ s: i.s, cx: i.x + i.w / 2 }));
  const bounds = cols.map((c, k) => ({
    lo: k === 0 ? -Infinity : (cols[k - 1].cx + c.cx) / 2,
    hi: k === cols.length - 1 ? Infinity : (c.cx + cols[k + 1].cx) / 2,
  }));
  const colOf = (it) => { const cx = it.x + it.w / 2; return bounds.findIndex(b => cx >= b.lo && cx < b.hi); };

  let dayCol = cols.findIndex(c => /^days?\b/i.test(c.s));
  if (dayCol < 0) dayCol = 0;
  const batchCol = cols.findIndex(c => /level|term|batch|section/i.test(c.s));
  const below = items.filter(i => i.y < headerY - tolY);

  const isBatch = (s) => /^L\s*\d\s*T\s*\d$/i.test(s);
  const anchors = (batchCol >= 0
    ? below.filter(i => colOf(i) === batchCol && isBatch(i.s))
    : below.filter(i => colOf(i) === dayCol && dayIndexOf(i.s) !== null)
  ).sort((a, b) => b.y - a.y);                       // top of the page first
  if (!anchors.length) return null;
  const diffs = anchors.slice(1).map((a, k) => anchors[k].y - a.y).filter(d => d > 0.5);
  const pitch = diffs.length ? median(diffs) : Math.max(median(anchors.map(a => a.h)) * 2.5, 6);
  const tolRow = pitch * 0.9;

  const rows = anchors.map(() => cols.map(() => []));
  const used = new Set(anchors);
  for (const it of below) {
    if (used.has(it)) continue;
    let best = -1, bestD = Infinity;
    anchors.forEach((a, k) => { const d = Math.abs(a.y - it.y); if (d < bestD) { bestD = d; best = k; } });
    if (best < 0 || bestD > tolRow) continue;
    const c = colOf(it);
    if (c < 0) continue;
    if (batchCol >= 0 && c === dayCol && dayIndexOf(it.s) !== null) continue;   // day labels are placed per block below
    rows[best][c].push(it);
  }
  anchors.forEach((a, k) => { rows[k][colOf(a)].push(a); });
  const text = (cell) => cell.sort((p, q) => (q.y - p.y) || (p.x - q.x)).map(i => i.s).join(' ').replace(/\s+/g, ' ').trim();
  const grid = rows.map(r => r.map(text));

  if (batchCol >= 0) {
    // A day label sits in the middle of its merged block; give it to the block's first row.
    const dayLabels = below.filter(i => colOf(i) === dayCol && dayIndexOf(i.s) !== null);
    const rank = (s) => { const m = /L\s*(\d)\s*T\s*(\d)/i.exec(s); return m ? Number(m[1]) * 10 + Number(m[2]) : 0; };
    const blocks = [];
    anchors.forEach((a, k) => {
      if (k === 0 || rank(a.s) <= rank(anchors[k - 1].s)) blocks.push({ first: k, last: k });
      else blocks[blocks.length - 1].last = k;
    });
    for (const b of blocks) {
      const top = anchors[b.first].y + pitch, bottom = anchors[b.last].y - pitch;
      const label = dayLabels.find(l => l.y <= top && l.y >= bottom);
      if (label) grid[b.first][dayCol] = label.s;
    }
  }
  const title = items.filter(i => i.y > headerY + tolY).sort((p, q) => (q.y - p.y) || (p.x - q.x)).map(i => i.s).join(' ');
  return { rows: [[title], cols.map(c => c.s), ...grid], merges: [] };
}

// ─── Public ──────────────────────────────────────────────────────────────────

function batchName(grid) {
  const m = /L\s*\d\s*T\s*\d/i.exec(grid.name || '');
  if (m) return m[0].replace(/\s+/g, '').toUpperCase();
  for (const row of grid.rows.slice(0, grid.hr)) {
    for (const c of row) { const b = /L\s*\d\s*T\s*\d/i.exec(c); if (b) return b[0].replace(/\s+/g, '').toUpperCase(); }
  }
  return '';
}

function titleOf(grid) {
  for (const row of grid.rows.slice(0, grid.hr)) {
    const t = row.map(c => String(c || '').trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');
    if (t.length > 4) return t.slice(0, 160);
  }
  return '';
}

function classesFromGrids(grids, meta) {
  const prepared = grids.map(g => Object.assign({}, g, { hr: headerRow(g.rows) })).filter(g => g.hr >= 0);
  if (!prepared.length) {
    throw new Error('No class routine found in this file. I need the grid with the time slots (8:20-09:50, 09:50-11:20 …) across the top and the days down the side.');
  }
  // The "all batches" sheet (with a Level-Term column) is the source of truth; the per-batch
  // sheets repeat it and lag behind. Use them only when there is no combined sheet.
  const combined = prepared.filter(g => /level|term|batch|section/i.test(g.rows[g.hr].join(' ')));
  const use = combined.length ? combined : prepared;
  const ctx = { day: null, batch: '', warnings: [] };
  const all = [];
  for (const g of use) {
    ctx.batch = batchName(g);
    if (meta.source !== 'pdf') ctx.day = null;            // a PDF page may continue the previous page's day
    all.push(...gridClasses(g.rows, g.merges, ctx, g.hr));
  }
  const seen = new Set();
  const classes = all.filter(c => {
    const k = [c.initial, c.course_code, c.day_of_week, c.start_time, c.end_time, c.room, c.batch].join('|');
    if (seen.has(k)) return false;
    seen.add(k); return true;
  });
  const counts = new Map();
  for (const c of classes) if (c.initial) counts.set(c.initial, (counts.get(c.initial) || 0) + 1);
  const initials = [...counts].map(([initial, count]) => ({ initial, count })).sort((a, b) => b.count - a.count || a.initial.localeCompare(b.initial));
  const byInitial = {};
  for (const { initial } of initials) byInitial[initial] = forInitial(classes, initial);
  return {
    title: titleOf(use[0]),
    source: meta.source,
    sheets: use.map(g => g.name),
    total: classes.length,
    classes,
    initials,
    byInitial,
    warnings: ctx.warnings,
  };
}

/** One teacher's week, sorted, with back-to-back slots of the same course joined. */
function forInitial(classes, initial) {
  const want = String(initial || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  if (!want) return [];
  const mine = (classes || []).filter(c => c.initial === want)
    .sort((a, b) => a.day_of_week - b.day_of_week || a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time));
  const out = [];
  for (const c of mine) {
    const p = out[out.length - 1];
    if (p && p.course_code === c.course_code && p.day_of_week === c.day_of_week && p.room === c.room && p.kind === c.kind && p.end_time >= c.start_time) {
      if (c.end_time > p.end_time) p.end_time = c.end_time;
      continue;
    }
    out.push(Object.assign({}, c));
  }
  return out;
}

/**
 * Read a routine file. buffer: Buffer / ArrayBuffer / Uint8Array; fileName decides PDF vs sheet
 * (a PDF is also recognised by its magic bytes).
 */
async function parseRoutine(buffer, fileName = '') {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer);
  if (!buf.length) throw new Error('The file is empty.');
  const ext = path.extname(String(fileName || '')).toLowerCase();
  const isPdf = ext === '.pdf' || buf.slice(0, 5).toString('latin1') === '%PDF-';
  let grids;
  if (isPdf) {
    grids = await pagesFromPdf(buf);
  } else {
    const XLSX = require('xlsx');
    let wb;
    try { wb = XLSX.read(buf, { type: 'buffer' }); }
    catch (e) { throw new Error('Could not read this file as a spreadsheet (' + e.message + '). Use the routine as PDF, Excel (.xlsx) or CSV.'); }
    grids = sheetsFromWorkbook(wb);
  }
  return classesFromGrids(grids, { source: isPdf ? 'pdf' : (ext === '.csv' ? 'csv' : 'excel') });
}

function validEntry(e) {
  return !!e && typeof e.course_code === 'string' && /\S/.test(e.course_code)
    && Number.isInteger(e.day_of_week) && e.day_of_week >= 0 && e.day_of_week <= 6
    && /^\d{2}:\d{2}$/.test(e.start_time || '') && /^\d{2}:\d{2}$/.test(e.end_time || '') && e.end_time > e.start_time;
}

/** "10 classes: Sat 2, Sun 1, Mon 2, Tue 2, Wed 3" */
function weekSummary(entries) {
  const n = entries.length;
  const order = [6, 0, 1, 2, 3, 4, 5];                   // the week here starts on Saturday
  const parts = order.map(d => [DAY_NAMES[d].slice(0, 3), entries.filter(e => e.day_of_week === d).length]).filter(p => p[1]).map(p => p.join(' '));
  return `${n} class${n === 1 ? '' : 'es'}${parts.length ? ': ' + parts.join(', ') : ''}`;
}

module.exports = {
  parseRoutine, forInitial, validEntry, weekSummary,
  // pieces, for tests
  parseCell, parseRange, dayIndexOf, gridClasses, gridFromItems, classesFromGrids, sheetsFromWorkbook, hhmm, DAY_NAMES,
};
