---
name: spec
description: Drafts a spec and acceptance criteria from a work item, then waits for human approval. Use when told "write a spec" or "create a spec for this work item" (Japanese, e.g. 「仕様を書いて」「この作業項目の spec を作って」), or when starting a koba cycle.
---

# spec — create a spec and acceptance criteria

Write one spec per work item. Do not implement.

## Steps

1. Read the work item (the user's request, or a file in `work-items/`). Do not fill gaps with guesses: write them as questions under "Decisions for a human". Start each item there with its point in bold, in a few words (`- **The end condition reads "Ends after 10"**: …`): the pull request of the work shows that lead alone, one line per decision, and links the spec for the rest (koba#27). Keep the purpose to one short paragraph for the same reason; details go below it.
2. Copy `specs/_template.md` to create `specs/NNN-short-name.md`. NNN is the highest existing number plus 1.
3. Write the acceptance criteria. One row is one criterion, and each has a "How to verify". Read the project's `CLAUDE.md` first: a criterion must not ask for a test that the project's own testing rules rule out (kotonoha record 2026-12-09-04). This holds for a spec written by hand as well.
   - Make "How to verify" something a machine can pass or fail (a test name, an E2E scenario, a command's exit code).
   - When you allow a fallback ("if X cannot be done, do Y"), say what shows that X was tried, and what goes with the fallback (for example a `kind: note` record). An instruction that depends on a condition and names no evidence gets skipped (kotonoha record 2026-12-09-02).
   - Do not write things that cannot be passed or failed, such as "easy to use" or "works correctly".
   - Do not fix a figure that work outside this spec changes on the base branch: the total number of tests in the summary line, a count of files. Another pull request merged first makes the figure wrong, and the run stops on a criterion nobody may meet. Write it against the base branch instead ("no test is removed or renamed": a command that compares with the base branch prints nothing), or count only what this spec adds (kotonoha record 2026-12-13-03: a spec asked for "193 passed", and the base branch had 205 by the time it ran).
   - Do not ask the run to reinstall the dependencies (`npm ci` and the like) to check a criterion: the app's `.koba/setup.sh` installs them outside the sandbox, and a reinstall inside it can leave them broken (kotonoha#483: "after `npm ci`" in a criterion led the implementer to run it, and the run stopped). Check the installed state as it is. This holds for a dependency the work item's patch adds too: when the patch (`work-items/<id>-*.patch`) changes a lock file, `koba-run` applies its dependency files and runs the setup again before the implementer starts, so the new dependency is installed (koba#36, kotonoha#635: a spec asked for `npm ci` after its patch added a dependency, and the run stopped). Do not write an install step into the spec's changes either.
   - For time-dependent behavior, write that it is checked by advancing the clock. Do not write it so that real time has to pass.
   - Go through the work item's "What is already decided" line by line: each decision that the implementation must show (a color, a word, a limit) gets a criterion, or goes under "Out of scope". A decision with no criterion is not built (kotonoha record 2026-12-11-02: the work item named a button color, no criterion did, and the first run left the old color).
4. If hard-to-undo decisions are included (data shape, visibility, authentication, public APIs, adding dependencies), list them in the `irreversible` field.
5. Fill `human_check`: each point that only a human's eye can judge before the merge (how a screen looks, whether a wording reads well), one short item each, naming the screenshot to look at. Leave it `[]` only when every criterion is passed or failed by a machine and the change shows nothing new to a user. `koba-merge` reads this list from the approved spec: with an empty list and `auto_merge` on, the work is merged without a human looking, so an empty list is a claim the owner approves together with the spec. A spec without the field waits for a human.
   Fill `issues` with the numbers of the issues the work item came from, when the spec resolves them in full (`issues: [45]`). `koba-merge` reads the list from the approved spec and ends the pull request with `Closes #45`, so that merging it closes them. Leave it `[]` when there is no issue, or when the spec does only part of one. A spec that gathers the open follow-up issues starts from the draft work item `koba-follow-ups` prints, which holds their points and the `issues` line (koba#20).
6. Before offering it for approval, have the draft cross-checked: call the `koba:verifier` agent with the path of the draft spec and the words "check this draft spec". It reads the project's `CLAUDE.md` and reports criteria that conflict with the project's testing rules, and criteria that cannot be passed or failed. Fix what it reports and call it again until it reports none; if you disagree with a finding, keep the criterion and write the disagreement under "Decisions for a human". Reading `CLAUDE.md` yourself in step 3 is not enough: the author of a criterion is the one least likely to see its conflict, and a conflict found after approval costs a whole run (kotonoha record 2026-12-11-02).
   In a session where the `koba:verifier` agent cannot be called (the plugin is not loaded), run `koba-spec-check <path of the spec>` in the app's repository instead: it starts the same verifier and prints the same list. Do not put another reader in its place: a reader without the verifier's instructions found a part of a conflict, the author fixed that part, and the rest cost a run (kotonoha record 2026-12-13-01).
7. Leave it at `status: draft`, show it to the user, and ask for approval. Show five things: the purpose, the acceptance criteria table, the decisions for a human, `human_check` (say plainly when it is empty: "this one is merged without you looking"), and the result of the cross-check in step 6.

## Approval

- Only a human can approve. When the user says they approve, change it to `status: approved`.
- After approval, a hook stops edits to the spec. When a change is needed, the user sets it back to `status: draft` and then fixes it.

## What not to write

- How to implement (which file to change and how). The implementer decides that.
- Features not in the work item. Write any that come to mind under "Out of scope".
