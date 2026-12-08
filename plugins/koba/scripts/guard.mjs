// PreToolUse hook (Edit / Write). It returns only "deny"; it never asks a human to confirm.
// In the factory no human is present, so there are two choices: "allowed" and "not possible".
// 1. Approved specs cannot be rewritten
// 2. Files that decide pass/fail cannot be rewritten
// 3. The implementer cannot rewrite specs
// Hard-to-undo changes (dependencies and so on) are not stopped here. Inside the branch they are free,
// and the merge gate (koba-merge) waits for human approval.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { globToRegExp, loadConfig, matchesAny, projectDir, readStdinJson, toRelative } from './lib.mjs';

function deny(reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
    }),
  );
  process.exit(0);
}

function isApprovedSpec(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  return !!m && /^status:\s*(approved|done)\b/m.test(m[1]);
}

const input = readStdinJson();
const dir = projectDir(input);
const config = loadConfig(dir);
const filePath = input.tool_input?.file_path || input.tool_input?.notebook_path;
if (!config || !filePath) process.exit(0);

const rel = toRelative(dir, filePath);
if (!rel) process.exit(0);

if (globToRegExp(config.spec_glob).test(rel)) {
  const full = join(dir, rel);
  if (existsSync(full) && isApprovedSpec(readFileSync(full, 'utf8'))) {
    deny(`koba: ${rel} is an approved spec. If it needs to change, record the reason with /koba:record and stop.`);
  }
}

// When a human changes these for maintenance, start Claude Code with KOBA_MAINTENANCE=1.
if (matchesAny(rel, config.protected_paths) && process.env.KOBA_MAINTENANCE !== '1') {
  deny(`koba: ${rel} decides pass/fail, so it cannot be changed. If needed, record the reason with /koba:record and stop.`);
}

const agent = String(input.agent_type || '');
if (agent.endsWith('implementer') && matchesAny(rel, config.implementer_denied_paths)) {
  deny(`koba: the implementer cannot change ${rel}. If the spec is missing something, report what is missing and stop.`);
}

process.exit(0);
