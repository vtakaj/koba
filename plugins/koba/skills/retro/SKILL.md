---
name: retro
description: Reads and classifies the accumulated records (.koba/log/) and puts together proposed changes to the koba foundation. Use when told "do a retrospective" or "propose improvements to koba" (Japanese, e.g. 「振り返りをして」「koba の改善案を出して」), or when 2 records of the same kind have accumulated.
---

# retro — turn records into improvement proposals for koba

## Steps

1. Read the records in `.koba/log/` that are `status: open`.
2. Count them by `category` and `where` (the stage where it happened). Also produce these numbers.
   - The number of `stopped`, `human_fix`, and `escaped` per spec. Count `note` records apart: they are not stops
   - Causes that occurred 2 or more times
   - From `.koba/evidence/*/merge.json`: the number with `would_auto` true, and how many of those a human rejected (used to judge when to turn on auto-merge)
   - From `.koba/evidence/*/run.json`: time and cost per item
3. Create the proposed changes. Choose the fix from the top of this order.
   1. Stop it on the spot with a hook or lint
   2. Add a verification step or a decision rule
   3. Fix the wording of a skill or template
4. For each proposed change, write the following.
   - The ID of the originating record
   - Which koba file to change and how
   - Which number in the next work item will confirm that it is fixed
5. `app-specific` records are not fed back to koba. Present them separately, as proposals for the app's CLAUDE.md or lint.
6. Show the user the list. Changes to koba are made in the koba repository only for those the user approved.

## When changing koba

- Commit the change in the koba repository, and write the ID of the originating record in `CHANGELOG.md`.
- Do not put a change that loosens a check (reducing verification, removing a stop condition) and a change to the thing being checked in the same commit.
- After the change, set the record's `status` to `merged` and add the koba version. Set those not adopted to `rejected` and write the reason.

## Signs that the approach needs rethinking

- Even after fixing koba, 3 records of the same category follow → stop fixing with wording, and switch to stopping it with a hook or by design
- Most records are `app-specific` → rethink the point of separating the foundation from the app
- Records are not being written → reduce the fields in the format
