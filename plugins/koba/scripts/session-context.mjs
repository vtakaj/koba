// SessionStart hook. Gives a session in a koba project koba's working rules (rules.md), from the plugin.
// Until v0.10 these rules were a section that koba-init wrote into the app's CLAUDE.md, so every change to them was a
// change to the app (ADR 0002). Claude Code adds a SessionStart hook's plain-text stdout to the session's context
// (https://code.claude.com/docs/en/hooks#sessionstart). Subagents do not get it: the implementer and the verifier
// carry what they need in their own definitions.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLUGIN_ROOT, loadConfig, projectDir, readStdinJson } from './lib.mjs';

const dir = projectDir(readStdinJson());
let config = null;
try {
  config = loadConfig(dir);
} catch {
  config = null;
}
if (config) process.stdout.write(readFileSync(join(PLUGIN_ROOT, 'rules.md'), 'utf8'));
