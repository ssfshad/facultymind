'use strict';

/**
 * Saved Bloom's analyses (migration 008). Question/CLO text only — never student data.
 */

const MAX_TITLE = 120;

function itemCount(result) {
  return Array.isArray(result && result.clo_mappings) ? result.clo_mappings.length : 0;
}

function makeTitle({ fileName, text, result }) {
  if (fileName) return String(fileName).slice(0, MAX_TITLE);
  const first = (text || '').replace(/\s+/g, ' ').trim()
    || ((result && result.clo_mappings && result.clo_mappings[0] && result.clo_mappings[0].clo_text) || '');
  return first.length > 60 ? first.slice(0, 57) + '…' : first;
}

function saveAnalysis(db, { courseCode, fileName, text, result }) {
  if (!result || typeof result !== 'object') throw new Error('No analysis result to save');
  const info = db.prepare(`
    INSERT INTO blooms_analyses (course_code, title, source, item_count, result_json)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    String(courseCode || result.course_code || 'Course').slice(0, 40),
    makeTitle({ fileName, text, result }),
    fileName ? 'upload' : 'paste',
    itemCount(result),
    JSON.stringify(result),
  );
  return Number(info.lastInsertRowid);
}

function updateAnalysis(db, id, result) {
  if (!result || typeof result !== 'object') throw new Error('No analysis result to save');
  const info = db.prepare(`
    UPDATE blooms_analyses
       SET result_json = ?, item_count = ?, updated_at = datetime('now')
     WHERE id = ?
  `).run(JSON.stringify(result), itemCount(result), id);
  return info.changes === 1;
}

function listAnalyses(db, limit = 50) {
  return db.prepare(`
    SELECT id, course_code, title, source, item_count, created_at, updated_at
      FROM blooms_analyses
     ORDER BY created_at DESC, id DESC
     LIMIT ?
  `).all(limit);
}

function getAnalysis(db, id) {
  const row = db.prepare('SELECT * FROM blooms_analyses WHERE id = ?').get(id);
  if (!row) return null;
  const { result_json, ...meta } = row;
  return { ...meta, result: JSON.parse(result_json) };
}

function deleteAnalysis(db, id) {
  return db.prepare('DELETE FROM blooms_analyses WHERE id = ?').run(id).changes === 1;
}

module.exports = { saveAnalysis, updateAnalysis, listAnalyses, getAnalysis, deleteAnalysis };
