---
name: record
description: Records each "stopped", "a human fixed it", "slipped past verification", or note a spec asks for, one file per case. Use when an agent escalates a decision to a human, when a human fixed something by hand, or when a defect is found after verification passed. Japanese triggers include 「止まった理由を記録して」「人が直した」「検証をすり抜けた」.
---

# record — record why work stopped

These records are the only input for improving the foundation (koba). Write one on the spot when it happens.

## When to write

| kind | Trigger |
|---|---|
| `stopped` | The agent could not proceed and escalated to a human (does not pass after 3 fixes, the spec is missing something, a hook stopped it) |
| `human_fix` | A human fixed it by hand, or added instructions to have it fixed |
| `escaped` | After verification passed, a human found a defect or a difference from the spec |
| `note` | The spec asks for a record when something happens ("if X, do Y and write a record"), and it happened. The work went on |

A `note` does not let you finish without verification: only the other three say that work stopped or went wrong.

## Steps

1. Copy `.koba/log/_template.md` to create `.koba/log/YYYY-MM-DD-NN.md` (NN is the sequence number for that day).
2. Fill in each field. For `factory_version`, use `koba.rev` from the most recent `.koba/evidence/*/result.json`.
3. Choose one `category`.

   | category | Meaning | Where to fix in koba |
   |---|---|---|
   | `instructions` | The way of working or an assumption was not communicated | Skills, templates |
   | `verification` | Verification was weak and let it through, or there was no means to check | Verification steps, decision rules |
   | `boundary` | Something that must not be touched was touched, or a rule was broken | Hooks, lint |
   | `environment` | A problem with tools, permissions, or the runtime environment | Hooks, commands, templates |
   | `app-specific` | Circumstances of this app only | Not fed back to koba |

4. Under `Proposal`, write in one sentence how to change koba so that it does not happen again. If nothing comes to mind, it may be left blank.

## Rules

- Write the facts (what happened, what the human did) separately from the proposal.
- When a command was denied or failed for a permission reason, find the cause before writing: read the deny rules in the settings, the git config, and the exact text of the refusal. Write the cause, or write "cause unverified".
- One cause, one record. If the same cause stops you again in the same run, add to the existing record.
- Do not fix koba on the spot because of a record. Fixes go through `/koba:retro` first.
