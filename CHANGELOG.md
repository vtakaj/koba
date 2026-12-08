# Changelog

Each entry names the record it came from (the ID in the app's `.koba/log/`).

## v0.3.1 (2026-12-08)

After the first clean run (kotonoha record 2026-12-08-08: three things a human still did by hand after spec 002 merged).

- `koba-merge` marks the spec `done` in the base branch after a merge, so that a merged spec cannot be run again
- `koba-merge` pushes the work branch before merging, so that the PR shows exactly what is merged, including the gate's last evidence commit
- `koba-merge` removes the worktree and deletes the local and remote work branches after a merge

## v0.3.0 (2026-12-08)

First retro (kotonoha records 2026-12-08-01, 03, 04, 05, 06, 07: six `environment` stops in one work item).

- `koba-run` runs a preflight before starting Claude Code and stops with exit code 2 if the run could not reach the merge gate: commit identity, `.koba/verify.sh`, the `claude` command, the remote, and a baseline verification on the untouched branch (records 01, 03, 04)
- `koba-run` itself runs the merge gate after the agent finishes, commits the run's own evidence first, then pushes the work branch and opens a PR. The agent no longer does these (record 07). `koba-run` exits with the gate's exit code
- `koba-merge` pushes the base branch to `origin` after a merge
- `koba-run` passes the permission for `koba-verify` on the command line; `koba-verify` runs outside the sandbox (`sandbox.excludedCommands`) and must be run alone (records 04, 05)
- record skill: find the cause of a refusal before writing, and write one record per cause (records 03, 06)
- implement skill: name files in `git add` (record 03)
- Fixed: the first character of a changed file's path was dropped in `result.json` (found in record 04's run)
- `KOBA_OFFLINE=1` skips the remote check and the pushes

Also in this version: the base language changed to English (the owner's decision; no record ID).

- `koba-run` replaces the local home path with `~` in `run.json` and `run.md` (the path contains the user name; evidence is committed)
- Repository content (docs, skills, agents, templates, code comments, console and error messages, test names, commit messages written by `koba-merge`) is now in English. The `blockers` and `waiting_for` text in `merge.json` is English too
- Added `README.ja.md`, the Japanese version of the README
- Added a language policy to `CLAUDE.md` and the `CLAUDE.fragment.md` template
- Renamed the `where` values in records: 仕様 → `spec`, 実装 → `implement`, 検証 → `verify`, 証拠 → `evidence`, コミット → `commit`, その他 → `other`
- Renamed the `category` values in records: 指示不足 → `instructions`, 検証不足 → `verification`, 境界違反 → `boundary`, 環境 → `environment`, アプリ固有 → `app-specific`
- Section headings in the record, spec, and evidence page templates are now in English

## v0.2.0 (2026-12-08)

Rebuilt on the assumption that no human is present (kotonoha records 2026-12-08-01, 2026-12-08-02).

- Removed "ask a human to confirm" from the pre-edit hook. It returns only "deny"
- Hard-to-undo changes are not stopped at edit time. `koba-verify` classifies "is human approval required", and the merge gate waits
- Added the merge gate `koba-merge`. It checks the re-run of verification, the verifier's verdict, whether anything changed after the verdict, and the risk classification. Auto-merge starts off, and "would it have passed if it had been on" is kept in the evidence
- Added `koba-run`, which runs one item inside a worktree. Operations that need confirmation are refused without waiting
- Added `.claude/settings.json` to the templates. It enables the sandbox, closes the way out of it, and allows the shell broadly inside it. `git merge`, pushing to main, force-pushing, and `koba-merge --approve` are denied
- No role can change the files that decide pass/fail (the verification settings, `.claude/settings.json`)

## v0.1.0 (2026-12-08)

The first version (not committed).

- Skills: spec, implement, verify, record, retro
- Roles: implementer, verifier
- Hooks: guard, stop-gate
- Commands: `koba-verify`, `koba-init`
