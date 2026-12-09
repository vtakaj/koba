---
name: spec
description: Drafts a spec and acceptance criteria from a work item, then waits for human approval. Use when told "write a spec" or "create a spec for this work item" (Japanese, e.g. 「仕様を書いて」「この作業項目の spec を作って」), or when starting a koba cycle.
---

# spec — create a spec and acceptance criteria

Write one spec per work item. Do not implement.

## Steps

1. Read the work item (the user's request, or a file in `work-items/`). Do not fill gaps with guesses: write them as questions under "Decisions for a human".
2. Copy `specs/_template.md` to create `specs/NNN-short-name.md`. NNN is the highest existing number plus 1.
3. Write the acceptance criteria. One row is one criterion, and each has a "How to verify". Read the project's `CLAUDE.md` first: a criterion must not ask for a test that the project's own testing rules rule out (kotonoha record 2026-12-09-04). This holds for a spec written by hand as well.
   - Make "How to verify" something a machine can pass or fail (a test name, an E2E scenario, a command's exit code).
   - When you allow a fallback ("if X cannot be done, do Y"), say what shows that X was tried, and what goes with the fallback (for example a `kind: note` record). An instruction that depends on a condition and names no evidence gets skipped (kotonoha record 2026-12-09-02).
   - Do not write things that cannot be passed or failed, such as "easy to use" or "works correctly".
   - For time-dependent behavior, write that it is checked by advancing the clock. Do not write it so that real time has to pass.
4. If hard-to-undo decisions are included (data shape, visibility, authentication, public APIs, adding dependencies), list them in the `irreversible` field.
5. Leave it at `status: draft`, show it to the user, and ask for approval. Show three things: the purpose, the acceptance criteria table, and the decisions for a human.

## Approval

- Only a human can approve. When the user says they approve, change it to `status: approved`.
- After approval, a hook stops edits to the spec. When a change is needed, the user sets it back to `status: draft` and then fixes it.

## What not to write

- How to implement (which file to change and how). The implementer decides that.
- Features not in the work item. Write any that come to mind under "Out of scope".
