'use strict';
// DASH-W6 (Shad, 2026-12-08): DASH's offline fallback. Claude answers first; when it is not
// signed in, offline or failing, FacultyMind's own local model (Settings > Local Model, qwen2.5:3b
// by default) answers commands and text. Screen help (Guide, Answer, solve, Hands) sends a
// screenshot and needs a vision model: the text model never gets an image. When none is
// installed, DASH asks once whether to download one through Ollama; "no" is remembered.
//
// Pure Node, no Electron: the host (src/main/dash2-host.js) injects how to ask and how to install.
const fs = require('fs');
const path = require('path');

const VISION_TAG = 'qwen3-vl:4b-instruct';
const NO_VISION_LINE = 'Screen help needs Claude or a local vision model; you can add one in DASH Settings.';
const DOWNLOADING_LINE = 'The local vision model is still downloading. Screen help works when it is done.';

// Conservative: only tags that say they see. An unknown model is a text model.
function isVisionModel(tag) {
  return /(^|[^a-z])vl\b|vision|llava|moondream|minicpm-v/i.test(String(tag || ''));
}
// Ollama lists "llama3.2:latest" for a model saved as "llama3.2".
function hasModel(models, tag) {
  const list = Array.isArray(models) ? models : [];
  const t = String(tag || '');
  if (!t) return false;
  return list.includes(t) || (!t.includes(':') && list.includes(t + ':latest'));
}
// Which local models DASH uses. own: DASH's own settings.localModel (set by its Settings setup),
// app: FacultyMind's model, installed: what Ollama has. text answers commands and plain asks;
// vision is the only one that ever gets a screenshot ('' when none is installed).
function pickLocalModels({ own = '', app = '', installed = [] } = {}) {
  const text = String(own || app || '');
  let vision = '';
  if (own && isVisionModel(own) && hasModel(installed, own)) vision = own;
  else vision = (Array.isArray(installed) ? installed : []).find(isVisionModel) || '';
  return { text, vision };
}

// The ask-once offer. file: where the answer is kept (DASH's data folder).
// ask(): Promise<boolean>, true = install. install(): Promise, the download itself.
function createVisionOffer({ file, ask, install, log = () => {} } = {}) {
  let pending = false, installing = false;
  function load() { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (_) { return {}; } }
  function save(rec) {
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(rec)); } catch (e) { log('vision offer not saved: ' + e.message); }
  }
  function state() { const r = load(); return { answer: r.answer || null, pending, installing }; }
  // A screen ask arrived, Claude cannot answer it and no vision model is installed. Returns the
  // line to show now; the question (first time only) runs beside it, never holding the ask up.
  function noVision() {
    if (installing) return DOWNLOADING_LINE;
    if (pending || load().answer) return NO_VISION_LINE;
    pending = true;
    Promise.resolve()
      .then(() => ask())
      .then((yes) => {
        save({ answer: yes ? 'yes' : 'no', at: new Date().toISOString() });
        if (!yes) return null;
        installing = true;
        return Promise.resolve(install()).finally(() => { installing = false; });
      })
      .catch((e) => log('vision offer: ' + ((e && e.message) || e)))
      .finally(() => { pending = false; });
    return NO_VISION_LINE;
  }
  return { noVision, state };
}

module.exports = { VISION_TAG, NO_VISION_LINE, DOWNLOADING_LINE, isVisionModel, hasModel, pickLocalModels, createVisionOffer };
