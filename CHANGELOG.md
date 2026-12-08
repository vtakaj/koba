# Changelog

Each entry names the record it came from (the ID in the app's `.koba/log/`).

## Unreleased

Changed the base language to English (the owner's decision; no record ID).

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
