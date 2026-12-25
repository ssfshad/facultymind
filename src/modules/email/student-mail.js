'use strict';
/**
 * student-mail.js (EMAIL-P8, audit D23, 2026-12-25) — the one rule for "is this student mail?".
 *
 * Student mail is drafted and summarised by the local model only, never by a cloud model. Before this file the
 * email code had four different tests (the instant category, the reply drafter, the new-email drafter and the
 * summary each had their own); every email file that decides it now asks here:
 *   - a student address: @s.diu.edu.bd, @std.diu.edu.bd, or @diu.edu.bd with a digit in the name part
 *     (staff at diu.edu.bd have plain names; daffodilvarsity.edu.bd is the staff domain)
 *   - a student identifier in the text: a DIU student ID (221-15-1234) or a name / ID from the student table
 *     (pii-guard.hasStudentIdentifier; when that table cannot be read the answer is yes: fail closed)
 *   - the local classifier's own "Students" label (ai_category, from the instant rule or the local model)
 * Everyday words such as "marks" or "result" alone do not make mail student mail (Shad, 2026-12-09: drafts of
 * ordinary mail may use the cloud model, which still redacts every identifier it knows).
 *
 * Pure apart from pii-guard reading the student table. Nothing is logged.
 */

const STUDENT_DOMAIN = /@(?:s|std)\.diu\.edu\.bd$/i;
const SHARED_DOMAIN = /@diu\.edu\.bd$/i;
const DIU_ID = /\b\d{3}-\d{2}-\d{3,5}\b/;

/** A student's address? */
function isStudentAddress(address) {
  const a = String(address || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(a)) return false;
  return STUDENT_DOMAIN.test(a) || (SHARED_DOMAIN.test(a) && /\d/.test(a.split('@')[0]));
}

/** A student identifier in the text (a DIU ID, or a name / ID from the student table)? Fails closed. */
function hasStudentIdentifier(text, opts) {
  const t = String(text || '');
  if (!t.trim()) return false;
  if (DIU_ID.test(t)) return true;
  try { return !!require('../security/pii-guard').hasStudentIdentifier(t, opts); } catch (_) { return true; }   // cannot check: treat as student
}

/** Every address a mail record carries: sender, Reply-To, To, Cc (whichever are there). */
function addressesOf(mail) {
  const m = mail || {};
  const out = [];
  if (m.from_email) out.push(String(m.from_email).toLowerCase());
  for (const k of ['reply_to', 'to', 'cc']) {
    if (m[k]) out.push(...require('./email-send-parse').parseAddressList(m[k]).map((a) => a.address));
  }
  return out;
}

/**
 * Is this student mail?
 *   mail   an inbox row or a full email: { from_email, reply_to?, to?, cc?, subject?, ai_category? }
 *   opts.text        more text to check for identifiers (the body, or the teacher's own words)
 *   opts.recipients  [{ address }] a new email goes to
 *   opts.addressesOnly  skip the identifier check (cheap: used for every inbox row when filtering)
 */
function isStudentMail(mail = {}, { text = '', recipients = [], addressesOnly = false, db } = {}) {
  const m = mail || {};
  if (m.ai_category === 'Students') return true;
  const addrs = [...addressesOf(m), ...(recipients || []).map((r) => String((r && r.address) || r || '').toLowerCase())];
  if (addrs.some(isStudentAddress)) return true;
  if (addressesOnly) return false;
  return hasStudentIdentifier([m.subject, m.from_name, text].filter(Boolean).join('\n'), db ? { db } : undefined);
}

module.exports = { isStudentMail, isStudentAddress, hasStudentIdentifier, addressesOf };
