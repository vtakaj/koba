---
name: record
description: Records each "stopped", "a human fixed it", "slipped past verification", or note a spec asks for, one record per case (an issue labeled koba-record). Use when an agent escalates a decision to a human, when a human fixed something by hand, or when a defect is found after verification passed. Japanese triggers include 「止まった理由を記録して」「人が直した」「検証をすり抜けた」.
---

# record — record why work stopped

These records are the only input for improving the foundation (koba). Write one on the spot when it happens.

A record is an issue labeled `koba-record` in the app's repository. It is never committed: things that belong to koba do not change the app's history (koba's ADR 0002).

## When to write

| kind | Trigger |
|---|---|
| `stopped` | The agent could not proceed and escalated to a human (does not pass after 3 fixes, the spec is missing something, a hook stopped it) |
| `human_fix` | A human fixed it by hand, or added instructions to have it fixed |
| `escaped` | After verification passed, a human found a defect or a difference from the spec |
| `note` | The spec asks for a record when something happens ("if X, do Y and write a record"), and it happened. The work went on |

A `note` does not let you finish without verification: only the other three say that work stopped or went wrong.

## Steps

1. Write the record as a file: `.koba/log/YYYY-MM-DD-NN.md` in the repository you are working in (create the folder if needed; git ignores it), starting from the template below. Write it out with the Write tool; there is no template file to copy: in a run the plugin's folder cannot be read (koba#23). NN is the next number for that day: count the files in `.koba/log/` and, when `gh` works here, the `koba-record` issues of that day (`gh issue list --label koba-record --state all --search "record YYYY-MM-DD in:title"`).
2. Fill in each field. `title` is one line that says what happened: it becomes the title of the issue. For `factory_version`, use `koba.rev` from the most recent `.koba/evidence/*/result.json`.
3. Choose one `category`.

   | category | Meaning | Where to fix in koba |
   |---|---|---|
   | `instructions` | The way of working or an assumption was not communicated | Skills, templates |
   | `verification` | Verification was weak and let it through, or there was no means to check | Verification steps, decision rules |
   | `boundary` | Something that must not be touched was touched, or a rule was broken | Hooks, lint |
   | `environment` | A problem with tools, permissions, or the runtime environment | Hooks, commands, templates |
   | `app-specific` | Circumstances of this app only | Not fed back to koba |

4. Under `Proposal`, write in one sentence how to change koba so that it does not happen again. If nothing comes to mind, it may be left blank.
5. Where the file goes from here:
   - **In a run** (on a `koba/*` branch, started by `koba-run`): leave the file where it is and do not commit it. The stop-gate reads it there, and `koba-run` files it as an issue when the run ends, then deletes it. A `kind: stopped` record goes into the issue that reports the stop, which then carries both labels, `koba-stopped` and `koba-record`.
   - **Outside a run** (an operator's session): open the issue yourself, then delete the file. Replace the local home path in the file with `~` first: the issue may be public.

     ```bash
     gh label create koba-record --force --color C2571A --description "A stop, a human fix, or an escaped defect, waiting for a koba retro"
     gh issue create --label koba-record --title "record YYYY-MM-DD-NN: <title>" --body-file .koba/log/YYYY-MM-DD-NN.md
     ```

     If `gh` is not available or the call fails, keep the file and say where it is: the next `koba-sync` or `koba-run` counts it, and it is filed the same way later.
   - A record file left in `.koba/log/` of the main checkout (a run could not open its issue) is filed the same way as outside a run.

## Template

```markdown
---
id: YYYY-MM-DD-NN
title: One line that says what happened (the title of the issue)
kind: stopped            # stopped / human_fix / escaped / note
spec: NNN
factory_version: v0.0.0
where: implement         # spec / implement / verify / evidence / commit / other
category: instructions   # instructions / verification / boundary / environment / app-specific
---

## What happened

## What the human did

## Proposal (how to change koba so it does not happen again)
```

## Rules

- Write the facts (what happened, what the human did) separately from the proposal.
- When a command was denied or failed for a permission reason, find the cause before writing: read the deny rules in the settings, the git config, and the exact text of the refusal. Write the cause, or write "cause unverified".
- One cause, one record. If the same cause stops you again in the same run, add to the existing record (the file, or a comment on its issue).
- Never commit anything under `.koba/log/`.
- Do not fix koba on the spot because of a record. Fixes go through `/koba:retro` first.
