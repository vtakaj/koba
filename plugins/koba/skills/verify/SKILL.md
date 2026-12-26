---
name: verify
description: Runs the machine verification, has the verifier cross-check the acceptance criteria against the evidence, and creates the evidence page that a human reads. Use when told "verify this" or "create the evidence" (Japanese, e.g. 「検証して」「証拠を作って」), or partway through implement.
argument-hint: "[spec ID]"
---

# verify — verify, and create the evidence page

## Steps

1. Run `koba-verify NNN`. Run `koba-verify` alone in a single Bash call (no `;`, `&&`, pipe, redirect, or `cd`). Verification that starts a browser, a simulator, or the like only works outside the sandbox, and when it is combined with other commands the whole thing runs inside the sandbox and fails. Read the result with a separate command, from `.koba/evidence/NNN/result.json` and `verify.log`. The project's `.koba/verify.sh` runs, and `verify.log` and `result.json` are left in `.koba/evidence/NNN/`. If it fails, end here and report the failing part.
2. Pass `koba:verifier` the path of the spec file and the path of the evidence folder. Do not pass how the implementation went or the implementer's report.
3. Based on the verifier's reply, write `.koba/evidence/NNN/report.md` in the format below.
4. Write the verifier's overall verdict to `.koba/evidence/NNN/verdict.json`. `head` is the value of `git rev-parse HEAD`. `koba-merge` checks that this verdict is `pass` and that no change subject to verification was made after `head`. Commit the code before the cross-check, so that `head` names exactly what the verifier looked at: in `result.json`, `uncommitted` must be empty apart from files you are about to write as evidence. If it is not, `head` does not describe what was verified.

   ```json
   { "spec": "NNN", "verdict": "pass", "head": "<commit ID>", "at": "2026-01-01T00:00:00Z", "follow_ups": ["AC-3: the test checks the label only with toBeTruthy()"] }
   ```

   `follow_ups` is the verifier's "Follow-ups" section, one string per line, word for word (`[]` for "None"). `koba-merge` opens one issue from them when it opens the pull request, so that they outlive the merge.

   `verdict` is `pass` if the verifier says "pass", and `reject` if it says "reject". Do not write a value different from the verifier's reply.

## Format of the evidence page

```markdown
# Evidence: spec NNN short description

- Verification: passed / failed (exit code of koba-verify)
- Verifier's verdict: pass / reject
- Human approval: required / not required (risk in result.json. If required, the files concerned and the reason)
- koba version: v0.2.0
- Date and time: 2026-01-01T00:00:00Z

## Cross-check of acceptance criteria

| ID | Criterion | What was checked | Verdict | Basis |
|---|---|---|---|---|
| AC-1 | … | Test name | met / not met / cannot verify | Log line, screenshot file name |

## Files touched

- List of files added, changed, or deleted (changed_files in result.json)
- Changes not in the spec: yes / no (if yes, what)
- Changes to tests or verification settings: yes / no (if yes, what)

## Screenshots

![description](file-name.png)

## Verifier's findings

- Weak tests (not checking an expected value, and so on)
- Points that could not be checked from the evidence
- Conditional instructions in the spec: which branch was taken, and what shows it

## Things for a human to check

- Points a machine cannot judge (appearance, wording, and so on). Start with the spec's `human_check` items

## Follow-ups

- Points that did not block the merge and are worth fixing afterwards (the same lines as `follow_ups` in verdict.json), or "None"
```

## Rules

- The verdict is one of the three. Do not mark something "met" without evidence.
- Write the table exactly as the verifier replied. Do not remove the verifier's findings on the judgment of whoever runs this skill.
- If there are screenshots, always put them on the page.
- Keep the headings of the format as they are. `koba-merge` copies the sections "Things for a human to check" and "Screenshots" into the pull request's body by their headings, and links the page for the rest. Write "Things for a human to check" so that it can be read alone, without the table above it.
- Write paths relative to the repository, never the full path of the worktree: the page is committed, the pull request links it and copies its "Things for a human to check" and "Screenshots" into its body, and `koba-merge` refuses a branch whose changes name the local home path.
