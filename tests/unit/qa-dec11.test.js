'use strict';
// Final pre-demo QA (2026-12-11 night): the rules widened that day over-matched ordinary sentences. Each case
// here was reproduced by the review before the fix.
const h = require('../helpers/harness');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const F = h.src('modules/ai/entity-fixups');
const R = h.src('modules/ai/intent-rules');
const RI = h.src('modules/schedule/routine-import');
const NOW = new Date(2026, 11, 11, 22, 30);
const intent = (s) => (R.classifyByRules(s) || {}).intent || null;

test('a number after "at/by" is an hour only when it is one', () => {
  assert.equal(F.parseWhen('remind me to look at 3 papers tomorrow', NOW), '2026-12-12T09:00:00');
  assert.equal(F.parseWhen('remind me to submit the report by 15 december', NOW), null);
  assert.equal(F.parseWhen('remind me to send them one by one tomorrow', NOW), '2026-12-12T09:00:00');
  assert.equal(F.quickEntities('REMINDER_SET', 'remind me to send them one by one tomorrow', NOW).reminder_text, 'Send them one by one');
  assert.equal(F.parseWhen('remind me at four to call the office', NOW), '2026-12-12T16:00:00');
  assert.equal(F.parseWhen('remind me tonight at 8 to grade the quiz', NOW), '2026-12-11T20:00:00');
});

test('a spoken duration does not stay in the reminder title', () => {
  assert.equal(F.quickEntities('REMINDER_SET', 'remind me in thirty minutes to call the dean', NOW).reminder_text, 'Call the dean');
  assert.equal(F.quickEntities('REMINDER_SET', 'remind me in half an hour to drink water', NOW).reminder_text, 'Drink water');
  assert.equal(F.quickEntities('REMINDER_SET', 'remind me at 11 at night to take medicine', NOW).reminder_text, 'Take medicine');
});

test('vault questions do not take course-data sentences', () => {
  for (const s of ['have i saved the marks', 'what marks did i store for rahim', 'did i store the attendance for today', 'which students have i kept in section a', 'what is a vault']) {
    assert.notEqual(intent(s), 'VAULT_SEARCH', s);
  }
  assert.equal(intent('what link have i saved in the vault'), 'VAULT_SEARCH');
  assert.equal(intent('which link did i save'), 'VAULT_SEARCH');
});

test('the schedule rule stays on the timetable', () => {
  for (const s of ['are there any students failing my class', 'my day was bad', 'when is my day off', 'where do i upload the routine', 'do i need to prepare for the class']) {
    assert.notEqual(intent(s), 'SCHEDULE_QUERY', s);
  }
  for (const s of ['any class today', 'what does my day look like', 'do i have a class tomorrow', 'read my schedule', "what's my schedule today"]) {
    assert.equal(intent(s), 'SCHEDULE_QUERY', s);
  }
});

test('email: a search or one email is not a send and not a standing filter', () => {
  assert.equal(intent('email from the dean about the budget'), 'EMAIL_SEARCH');
  for (const s of ['send me the latest email', 'send the marks sheet by email']) assert.notEqual(intent(s), 'EMAIL_SEND', s);
  assert.equal(intent('send an email to rahim saying hello'), 'EMAIL_SEND');
  for (const s of ['open the payment email', 'give me a summary of work emails', 'show me the otp email']) assert.notEqual(intent(s), 'EMAIL_RULE', s);
  assert.equal(intent('show me the advertisement emails'), 'EMAIL_RULE');
  assert.equal(intent('only student mails today'), 'EMAIL_RULE');
});

test('routine: a room with letters is a room, not a second course', () => {
  assert.deepEqual(RI.parseCell('ICE 3144 (KT-304) DB').map(c => [c.code, c.room, c.initial]), [['ICE3144', 'KT-304', 'DB']]);
  assert.deepEqual(RI.parseCell('ICE2341 (CL 304) DB').map(c => [c.code, c.initial]), [['ICE2341', 'DB']]);
  assert.deepEqual(RI.parseCell('ICE2341 (403) DB / ICE3143 (402) MRH').map(c => c.code), ['ICE2341', 'ICE3143']);
});
