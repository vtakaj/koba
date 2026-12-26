# koba — working rules

koba is the foundation for a software factory. It is built as a Claude Code plugin and loaded from an app's repository (kotonoha first).

## What goes here

- Only mechanisms that apply to any app (the flow of one cycle, hooks, the evidence format, the record format)
- App-specific things (specs, what the verification runs, lint settings, records of why work stopped) go in the app's repository

## Design principles

- Do not add mechanisms that ask a human to confirm. Hooks return only "deny". The choices are "allowed", "not possible", and "record and stop"
- Draw the line by whether something can be undone, not by the kind of operation. Inside a work branch anything goes; the gate is at the point of entering main
- Do not assume a user's personal settings (a global CLAUDE.md and so on). Decide by what a factory should be
- Pass/fail and gate decisions are made from command exit codes and recorded files, not from an agent's report

## Rules for changes

- The reason for a change is based on the app's records (issues labeled `koba-record` in the app's repository; `.koba/log/` files before v0.11.0). Do not add mechanisms on a guess
- After a change, make `scripts/check.sh` pass
- Write the ID of the originating record in `CHANGELOG.md`
- Do not put a change that loosens a check and a change to the thing being checked in the same commit
- Choose the fix in this order: stop it with a hook or lint → add a verification step → fix the wording of a skill
- Keep the `version` in `plugins/koba/.claude-plugin/plugin.json` and the git tag (`v0.1.0`) the same

## Language

- Write repository content (code comments, docs, specs, records, commit messages) in English
- User-facing docs also have a Japanese version (`*.ja.md`). Keep it in sync with the English one
- Reply to a person in that person's language

## Layout

| Place | Contents |
|---|---|
| `plugins/koba/skills/` | spec, implement, verify, record, retro |
| `plugins/koba/agents/` | implementer, verifier |
| `plugins/koba/hooks/hooks.json` | the rules at the start of a session (session-context), the deny before an edit (guard), the check before finishing (stop-gate) |
| `plugins/koba/scripts/` | the hooks and commands themselves (Node) |
| `plugins/koba/bin/` | `koba-run`, `koba-verify`, `koba-merge`, `koba-sync`, `koba-spec-check`, `koba-prune`, `koba-follow-ups`, `koba-init` |
| `plugins/koba/templates/` | templates placed in the app |
| `plugins/koba/rules.md` | koba's working rules, given to sessions in an app by the SessionStart hook |
| `tests/` | tests for the hooks and commands |
| `docs/adr/` | decisions and their reasons (architecture decision records) |
| `docs/design/` | design docs, written before a larger change is built |

## Known constraints

- The hook only sees Edit and Write. It cannot stop rewrites done through the shell
- The hooks and commands run on Node
- Check the Claude Code specification in the official documentation (https://code.claude.com/docs/en/plugins-reference and others) before writing
