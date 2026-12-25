'use strict';
/**
 * fake-dom.js — a small DOM stand-in for running a renderer file under node:test (the project has no
 * jsdom). Elements keep real parent/child links, so keyed list updates, focus and scroll can be checked;
 * innerHTML is stored as a string (not parsed). getElementById creates a detached element for an id
 * the page does not have yet, like the older inline stubs in the email tests.
 *
 *   const dom = createDom();
 *   const ctx = dom.run('src/renderer/js/email.js', { api: { email: {...} } });
 *   dom.el('email-inbox-list').children ...
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');

class FakeElement {
  constructor(doc, tag = 'div') {
    this.ownerDocument = doc;
    this.tagName = String(tag).toUpperCase();
    this.childNodes = [];
    this.parentNode = null;
    this.dataset = {};
    this.style = {};
    this.attrs = {};
    this.listeners = {};
    this.className = '';
    this.disabled = false;
    this.title = '';
    this.scrollTop = 0;
    this.writes = 0;          // innerHTML assignments on this element
    this._html = '';
    this._text = null;
    const self = this;
    this.classList = {
      add: (...c) => { const s = self._cls(); c.forEach(x => s.add(x)); self.className = [...s].join(' '); },
      remove: (...c) => { const s = self._cls(); c.forEach(x => s.delete(x)); self.className = [...s].join(' '); },
      contains: (c) => self._cls().has(c),
      toggle: (c, force) => { const s = self._cls(); const on = force === undefined ? !s.has(c) : !!force; if (on) s.add(c); else s.delete(c); self.className = [...s].join(' '); return on; },
    };
  }
  _cls() { return new Set(String(this.className || '').split(/\s+/).filter(Boolean)); }

  get id() { return this.attrs.id || ''; }
  set id(v) { this.attrs.id = String(v); this.ownerDocument.ids.set(String(v), this); }

  get children() { return this.childNodes.slice(); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get nextSibling() { const s = this.parentNode && this.parentNode.childNodes; return s ? s[s.indexOf(this) + 1] || null : null; }
  get previousSibling() { const s = this.parentNode && this.parentNode.childNodes; return s ? s[s.indexOf(this) - 1] || null : null; }

  appendChild(c) { return this.insertBefore(c, null); }
  insertBefore(c, ref) {
    if (c.parentNode) c.parentNode._detach(c);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(c); else this.childNodes.splice(i, 0, c);
    c.parentNode = this;
    this.ownerDocument.mutations++;
    return c;
  }
  _detach(c) {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) this.childNodes.splice(i, 1);
    c.parentNode = null;
    this.ownerDocument.mutations++;
    if (this.ownerDocument.activeElement && c.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = null;
  }
  removeChild(c) { this._detach(c); return c; }
  remove() { if (this.parentNode) this.parentNode._detach(this); }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }

  get innerHTML() { return this._html + this.childNodes.map(c => c.outerHTML).join(''); }
  set innerHTML(v) {
    for (const c of this.childNodes.slice()) this._detach(c);
    this._html = String(v);
    this._text = null;
    this.writes++;
    this.ownerDocument.writes++;
  }
  get outerHTML() {
    const t = this.tagName.toLowerCase();
    const a = (this.attrs.id ? ` id="${this.attrs.id}"` : '') + (this.className ? ` class="${this.className}"` : '')
      + Object.entries(this.dataset).map(([k, v]) => ` data-${k.replace(/[A-Z]/g, m => '-' + m.toLowerCase())}="${v}"`).join('');
    return `<${t}${a}>${this.innerHTML}</${t}>`;
  }
  get textContent() { return this._text !== null ? this._text : this.innerHTML.replace(/<[^>]*>/g, ''); }
  set textContent(v) { for (const c of this.childNodes.slice()) this._detach(c); this._text = String(v); this._html = ''; }

  setAttribute(k, v) {
    if (k === 'id') this.id = v;
    else if (k === 'class') this.className = String(v);
    else if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
    else this.attrs[k] = String(v);
  }
  getAttribute(k) {
    if (k === 'class') return this.className;
    if (k.startsWith('data-')) return this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] ?? null;
    return this.attrs[k] ?? null;
  }
  removeAttribute(k) { delete this.attrs[k]; }

  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn); }
  /** Fire an event at this element; it bubbles up the parents. Returns the promises of async handlers. */
  dispatch(type, extra = {}) {
    const ev = { type, target: this, defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; }, stopPropagation() { ev.stopped = true; }, ...extra };
    const out = [];
    for (let n = this; n && !ev.stopped; n = n.parentNode) for (const fn of n.listeners[type] || []) out.push(fn(ev));
    return Promise.all(out);
  }
  click() { return this.dispatch('click'); }

  focus() { this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }

  matches(sel) {
    return String(sel).split(',').some(s => matchOne(this, s.trim()));
  }
  closest(sel) { for (let n = this; n; n = n.parentNode) if (n.matches && n.matches(sel)) return n; return null; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.childNodes) { if (c.matches(sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

// '.a.b', '#id', 'div', '[data-x]', '[data-x="v"]', combined (no descendant combinators)
function matchOne(el, sel) {
  const re = /([#.]?[\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g;
  let m, any = false;
  while ((m = re.exec(sel))) {
    any = true;
    if (m[1]) {
      const s = m[1];
      if (s[0] === '#') { if (el.id !== s.slice(1)) return false; }
      else if (s[0] === '.') { if (!el._cls().has(s.slice(1))) return false; }
      else if (el.tagName !== s.toUpperCase()) return false;
    } else {
      const v = el.getAttribute(m[2]);
      if (v === null || v === undefined) return false;
      if (m[3] !== undefined && String(v) !== m[3]) return false;
    }
  }
  return any;
}

function createDom() {
  const doc = {
    ids: new Map(), writes: 0, mutations: 0, activeElement: null, listeners: {},
    createElement: (tag) => new FakeElement(doc, tag),
    getElementById: (id) => { if (!doc.ids.has(id)) new FakeElement(doc).id = id; return doc.ids.get(id); },
    querySelector: (sel) => doc.body.querySelector(sel),
    querySelectorAll: (sel) => doc.body.querySelectorAll(sel),
    addEventListener: (t, fn) => { (doc.listeners[t] = doc.listeners[t] || []).push(fn); },
  };
  doc.body = new FakeElement(doc, 'body');
  const el = (id) => doc.getElementById(id);

  /** Run a renderer file with window.api = api; returns the vm context. */
  function run(file, { api = {}, extra = {} } = {}) {
    const opened = [];
    const window = { api, open: (u) => { opened.push(u); } };
    const ctx = {
      window, document: doc, console, setTimeout, clearTimeout, Date, Promise, JSON, Math,
      confirm: () => true, opened, ...extra,
    };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx);
    return ctx;
  }

  /** Put an element with this id into the page body (so it has a parent). */
  function mount(id, parent = doc.body, tag = 'div') {
    const e = doc.getElementById(id);
    if (tag && e.tagName !== tag.toUpperCase()) e.tagName = tag.toUpperCase();
    parent.appendChild(e);
    return e;
  }

  return { doc, el, run, mount, FakeElement };
}

module.exports = { createDom, FakeElement };
