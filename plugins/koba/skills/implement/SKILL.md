---
name: implement
description: Takes an approved spec through one cycle, from implementation to verification, building the evidence, and the merge gate. Use when told "implement spec NNN" or "run this spec" (Japanese, e.g. 「仕様 NNN を実装して」「この spec を流して」), or when called from koba-run.
argument-hint: "[spec ID]"
---

# implement — run an approved spec through one cycle

No human is present. Do not ask for confirmation: either go through to the end, or record and stop.

## Before starting

1. Read the target spec from `specs/`. Do not start unless it is `status: approved`.
2. Check that you are on the work branch `koba/NNN-short-name`. If not, create it and switch to it (when called from `koba-run`, you are already on it).

## Implementation

3. Hand the implementation to `koba:implementer`, passing the path of the spec file. Pass only the path and "write the tests that meet the acceptance criteria first". Do not tell it how to implement.
4. When it returns, run `koba-verify NNN`. Run `koba-verify` alone in a single Bash call (no `;`, `&&`, pipe, redirect, or `cd`). Verification that starts a browser, a simulator, or the like only works outside the sandbox, and when it is combined with other commands the whole thing runs inside the sandbox and fails. A hook denies such a call. Read the result with a separate command, from `.koba/evidence/NNN/result.json` and `verify.log`. Pass/fail is decided by the exit code of this command alone, not by the implementer's report that it is done.
5. If it fails, pass the failing part of `.koba/evidence/NNN/verify.log` to the implementer and have it fixed. At most 3 fixes in total.
6. Once it passes, commit the code. Name files or folders in `git add` (`git add -A` and `git add .` may be denied by the user's settings). Put the koba version in use at the end of the message as a trailer (the version is `koba.rev` in `.koba/evidence/NNN/result.json`).

   ```
   spec NNN: short description

   Koba: v0.2.0
   Spec: specs/NNN-short-name.md
   ```

   The message is exactly this shape. Before the first commit, read what the project's and the user's CLAUDE.md say about commit messages (for example, whether to add `Co-Authored-By` or "Generated with" lines) and follow it from the first commit on, so that no commit has to be amended afterwards. This applies to every commit you make in this run, including the evidence commit in step 10.

## Cross-check and evidence

7. Before the cross-check, list the files under `.koba/evidence/NNN/` that the spec names as holding the output of a criterion or a check (for example `ac2.txt`, `ac4.txt`, `e2e.txt`). For each one, run the command the spec gives for it on the committed code and write its output to that file. A file written by an earlier prototype is not there: the evidence folder of the run starts empty apart from `baseline.txt`. When a command cannot be run here, write the file with one line that says so and why, and tell the verifier (koba#40: three kotonoha runs in a row left `ac2.txt`, `ac4.txt` or `e2e.txt` out, and the verifier had to run them again or note the gap).
8. Following the steps of `/koba:verify NNN`, have the verifier do the cross-check, and create the evidence page (`report.md`) and the verdict (`verdict.json`).
9. If the verifier rejects, pass its findings to the implementer and go back to 4 (the count is cumulative).

## Merge gate

10. Commit the evidence page and the verdict (name the folder: `git add .koba/evidence/NNN`).
11. Do not push, open a PR, or run `koba-merge` yourself. `koba-run` does all three after you finish, outside the sandbox: they need a browser, the keychain, and SSH keys, which you do not have here. If you were not started by `koba-run`, tell the human to run `koba-merge NNN` on this branch.
12. Finally, report the following briefly: the verification result, the verifier's verdict, the path of the evidence page, things for a human to check, and the number of records written.
13. If records were written in this run, add a draft retro to the report, under the heading "Draft retro": for each record, follow steps 3 to 5 of `/koba:retro` (the proposed change, the koba file it would touch, the number that would confirm it). The human reads it together with the pull request. It is a draft: do not change koba, and leave the records as they are.

## When you cannot proceed

In any of the following cases, stop there. Write a `kind: stopped` record with `/koba:record`, and finish. Do not commit the record: it is a file in `.koba/log/`, which git ignores, and `koba-run` files it as an issue together with the report of the stop.

- Verification or the cross-check does not pass after 3 fixes
- The spec is missing something, or the criteria contradict each other
- A hook or permission stopped you (do not work around it by another route)

Do none of these: weaken verification, delete tests, or reinterpret a criterion.

## Rules

- Run only one item at a time.
- Write and change files with the Edit and Write tools, not through the shell: a heredoc or a script that holds source code (`cat <<'EOF'`, `python3 - <<'EOF'`) can be denied by the permission check, with no rule named (kotonoha record 2026-12-11-01). Say the same to the agents you hand work to. In the implementer's session a hook denies a heredoc that writes a file (kotonoha#396).
- Do not use `git merge`, pushing to main, force-pushing, or `--approve` of `koba-merge`.
- Also record with `/koba:record` any "a human fixed it" or "it slipped past verification" that happened along the way.
