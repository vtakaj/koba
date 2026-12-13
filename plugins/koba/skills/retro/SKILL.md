---
name: retro
description: Reads and classifies the accumulated records (open issues labeled koba-record) and puts together proposed changes to the koba foundation. Use when told "do a retrospective" or "propose improvements to koba" (Japanese, e.g. 「振り返りをして」「koba の改善案を出して」), or when `koba-sync` or `koba-run` reports open records.
---

# retro — turn records into improvement proposals for koba

## Steps

1. Read the open records: the issues labeled `koba-record` in the app's repository (`gh issue list --label koba-record --state open`, then `gh issue view N --comments` for each), and any record file left in `.koba/log/` (file those first with `/koba:record`). An issue labeled both `koba-stopped` and `koba-record` is the record of a stop, and its comments may hold a later stop of the same spec.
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

## When it runs

Nothing starts a retro by itself. `koba-sync` (after each merge) and `koba-run` (at its end) print the number of open records (open `koba-record` issues, plus record files not filed yet) and name this skill, and `/koba:implement` ends its report with a draft retro for the records its run wrote. When you see that line and a human is present, offer the retro then: do not leave it for "the next retro".

Not everything that should become a record is written by an agent in a run: a check that fails after the merge, or a human fixing something by hand between runs, has nobody to write it. When you learn of one, write the record with `/koba:record` first.

## When changing koba

- Commit the change in the koba repository, and write the ID of the originating record in `CHANGELOG.md`.
- Do not put a change that loosens a check (reducing verification, removing a stop condition) and a change to the thing being checked in the same commit.
- After the change, close each record's issue with a comment that names the koba version that adopted it (`gh issue close N --comment "Adopted in koba vX.Y.Z: …"`). Close those not adopted with a comment that says why (`--reason "not planned"`). `app-specific` records are closed the same way, naming where they went in the app. An issue stays open until its outcome is decided: that is what "open record" means.
- When the decision changes who decides something, what a gate lets through, or turns down an alternative that will be proposed again, write an ADR in koba's `docs/adr/` (see its README for when and how). The CHANGELOG line then points at the ADR instead of repeating the reasons. A change that needs its parts explained before it is built gets a design doc in `docs/design/` first.

## Signs that the approach needs rethinking

- Even after fixing koba, 3 records of the same category follow → stop fixing with wording, and switch to stopping it with a hook or by design
- Most records are `app-specific` → rethink the point of separating the foundation from the app
- Records are not being written → reduce the fields in the format
