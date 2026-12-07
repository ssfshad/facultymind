'use strict';
// FacultyMind (DASH2-1): DASH 2.0 no longer keeps its own Claude Code pool.
// There is ONE locked-down pool for the whole app, src/modules/ai/claude-pool.js
// (DASH2-3, commit 49b53f1). This file re-exports it so DASH's relative
// requires (src/ai.js, tests) keep working, and createClaudePool() hands back
// the shared singleton instead of starting a second pool.
//
// Only the CLI path is forwarded: the cwd and prompt folder are the shared
// pool's own (userData/dash2/claude-cwd and claude-prompts). The first caller's
// options win (FacultyMind's model-router or DASH, whichever asks first); both
// resolve the same `claude` on PATH. ANTHROPIC_API_KEY is stripped by the
// shared pool itself. The host calls closePool() once at quit.
const shared = require('../../modules/ai/claude-pool');

function createClaudePool(opts = {}) {
  return shared.getPool(opts && opts.cliPath ? { cliPath: opts.cliPath } : {});
}

module.exports = Object.assign({}, shared, { createClaudePool });
