'use strict';
// EMAIL-FULL-HTML (2026-12-25): DASH's "Show whole email" (dash-actions.js email:full) showed a placeholder for an
// HTML-only email. Now main's email:get also returns the text as the backend decodes it (email-text.messageText),
// and the chat shows that text. Through the real IPC handler (main.js booted on the fake Electron) and the real
// dash-actions.js in a vm. Gmail is a stub; every person and message here is invented.

const h = require('../helpers/harness');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML_ONLY = { id: 'msgFull0001', threadId: 'thrFull1', subject: 'Room change', from_name: 'Exam Office', from_email: 'exam@x.edu',
  to: 'teacher@x.edu', cc: '', reply_to: '', message_id: '<full1@mail.example>', references: '', received_at: '2026-12-24T09:00:00Z',
  text: '', snippet: 'It’s confirmed', attachments: [],
  html: '<html><head><style>p{color:red}</style></head><body><p>It&rsquo;s confirmed &mdash; the viva moves to room 404&hellip;</p><script>alert(1)</script><ul><li>Bring the marks sheet</li></ul></body></html>' };

/** The real dash-actions.js in a vm with a fake window; returns what the chat said. */
function dashActions(emailGet) {
  const said = [];
  const window = { api: { email: { get: emailGet } },
    chatSync: { appendAiMsg: (text, buttons) => said.push({ text, buttons }), appendThinking: () => 't', removeThinking() {} },
    dispatchEvent() {}, CustomEvent: function CustomEvent() {} };
  const document = { querySelector: () => null, querySelectorAll: () => [], createElement: () => ({}), getElementById: () => null };
  const ctx = { window, document, console, setTimeout, CustomEvent: window.CustomEvent };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(h.ROOT, 'src/renderer/js/dash-actions.js'), 'utf8'), ctx);
  return { run: (a) => ctx.window.DashActions.run(a), said };
}

describe('EMAIL-FULL-HTML: an HTML-only email shows its text in the chat', () => {
  let backend, realGetEmail;
  before(async () => {
    await h.bootMain();
    backend = h.src('modules/email/email-backend');
    realGetEmail = backend.getEmail;
    backend.getEmail = async (_k, id) => ({ ...HTML_ONLY, id });
  });
  after(() => { backend.getEmail = realGetEmail; });

  test('email:get returns the decoded text beside the message', async () => {
    const r = await h.invoke('email:get', 'msgFull0001');
    assert.equal(r.ok, true, r.error);
    assert.equal(r.data.html, HTML_ONLY.html, 'the Email screen still gets the HTML');
    assert.match(r.plain, /^It’s confirmed — the viva moves to room 404…/);
    assert.match(r.plain, /• Bring the marks sheet/);
    assert.doesNotMatch(r.plain, /alert|color:red|<p>/);
  });

  test('"Show whole email" in the chat shows that text, not a placeholder', async () => {
    const real = await h.invoke('email:get', 'msgFull0001');
    const d = dashActions(async () => real);
    await d.run('email:full:msgFull0001');
    const last = d.said.at(-1);
    assert.match(last.text, /\*\*Room change\*\*/);
    assert.match(last.text, /It’s confirmed — the viva moves to room 404/);
    assert.doesNotMatch(last.text, /formatted|has no text to show/);
    assert.equal(last.buttons[0].action, 'email:open:msgFull0001');
  });

  test('a plain-text email is shown as before', async () => {
    const d = dashActions(async () => ({ ok: true, data: { subject: 'Hello', from_name: 'Exam Office', from_email: 'exam@x.edu', text: 'Line one\r\nLine two', html: '', attachments: [] } }));
    await d.run('email:full:msgPlain001');
    assert.match(d.said.at(-1).text, /Line one\nLine two/);
  });
});
