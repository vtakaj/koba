#!/usr/bin/env node
// koba-spec-check <spec ID or path>: has the verifier read a spec before it is offered for approval.
//
// The spec skill asks for this cross-check (step 6), and it can only do so in a session that has the plugin loaded.
// A spec written anywhere else skipped it (kotonoha record 2026-12-13-01). This command starts the verifier by
// itself, so the check can be run from any shell, on a draft or on a spec waiting in a pull request.
//
// It reads and reports. It decides nothing: the reply is an agent's report, not a gate.
// Exit code: 0 the check ran (read the findings) / 1 the check did not run / 64 usage
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { PLUGIN_ROOT, loadConfig, tryGit } from './lib.mjs';

function fail(message, code = 64) {
  console.error(`koba-spec-check: ${message}`);
  process.exit(code);
}

const target = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!target) fail('usage: koba-spec-check <spec ID or path>');
const top = tryGit(process.cwd(), ['rev-parse', '--show-toplevel']);
if (!top) fail('run this inside a git repository.');
if (!loadConfig(top)) fail('.koba/config.json not found.');

// A path is taken as it is; an ID is looked up in specs/ of the tree the command is run in.
let spec = existsSync(resolve(target)) ? resolve(target) : null;
if (!spec) {
  const dir = join(top, 'specs');
  const name = existsSync(dir) ? readdirSync(dir).find((f) => f.startsWith(`${target}-`) && f.endsWith('.md')) : null;
  if (!name) fail(`no spec found for "${target}".`);
  spec = join(dir, name);
}
const rel = relative(top, spec);
if (rel.startsWith('..')) fail('the spec is outside this repository.');

if (spawnSync('claude', ['--version'], { encoding: 'utf8' }).status !== 0) fail('the `claude` command is not on PATH.', 1);

console.error(`koba-spec-check: the verifier is reading ${rel} …`);
const run = spawnSync(
  'claude',
  ['-p', `Check this draft spec: ${rel}. There is no evidence folder.`, '--plugin-dir', PLUGIN_ROOT, '--agent', 'koba:verifier', '--permission-prompts', 'none', '--output-format', 'json'],
  { cwd: top, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] },
);
let said = null;
try {
  said = JSON.parse(run.stdout);
} catch {
  // Not JSON: the run did not end the way a finished one does.
}
if (run.status !== 0 || !said || said.is_error || typeof said.result !== 'string' || !said.result.trim()) {
  fail('the verifier did not finish. Nothing was checked.', 1);
}
console.log(said.result.trim());
