// PreToolUse hook (Bash). It returns only "deny"; it never asks a human to confirm.
// koba-verify has to be the whole of its Bash call. Joined to another command (`cd dir; koba-verify 009`), piped, or
// redirected, the call runs inside the sandbox, where verification that starts a simulator or a browser fails for a
// reason that has nothing to do with the change (kotonoha record 2026-12-12-01). The instruction alone did not hold.
// The implementer writes files with the Edit and Write tools only: a heredoc that writes a file is denied in its
// session (kotonoha#396; the instruction has been in its definition since v0.7.2). Other sessions are left alone.
import { loadConfig, projectDir, readStdinJson, verifyNotAlone, writesWithHeredoc } from './lib.mjs';

const input = readStdinJson();
if (!loadConfig(projectDir(input))) process.exit(0);

const deny = (reason) => {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  process.exit(0);
};
const command = input.tool_input?.command;

if (verifyNotAlone(command)) {
  deny('koba: run koba-verify alone in a single Bash call, from the top of the project: `koba-verify NNN`, with no `cd`, `;`, `&&`, pipe or redirect. Joined to other commands it runs inside the sandbox and fails. Read the result with a separate command, from .koba/evidence/NNN/result.json and verify.log.');
}
// A plugin's subagent reports its type with the plugin's name in front (`koba:implementer`).
if (/(?:^|:)implementer$/.test(String(input.agent_type || '')) && writesWithHeredoc(command)) {
  deny('koba: write and change files with the Edit and Write tools, not with a heredoc in the shell (a script fed to an interpreter, or output sent to a file). Such a call can be denied by the permission check with no rule named, and nothing else sees how the file was written.');
}
process.exit(0);
