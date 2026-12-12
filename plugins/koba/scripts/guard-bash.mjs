// PreToolUse hook (Bash). It returns only "deny"; it never asks a human to confirm.
// koba-verify has to be the whole of its Bash call. Joined to another command (`cd dir; koba-verify 009`), piped, or
// redirected, the call runs inside the sandbox, where verification that starts a simulator or a browser fails for a
// reason that has nothing to do with the change (kotonoha record 2026-12-12-01). The instruction alone did not hold.
import { loadConfig, projectDir, readStdinJson, verifyNotAlone } from './lib.mjs';

const input = readStdinJson();
if (!loadConfig(projectDir(input))) process.exit(0);

if (verifyNotAlone(input.tool_input?.command)) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason:
          'koba: run koba-verify alone in a single Bash call, from the top of the project: `koba-verify NNN`, with no `cd`, `;`, `&&`, pipe or redirect. Joined to other commands it runs inside the sandbox and fails. Read the result with a separate command, from .koba/evidence/NNN/result.json and verify.log.',
      },
    }),
  );
}
process.exit(0);
