<!-- koba -->
## Working with koba (software factory)

This repository is developed on koba. Work on the assumption that no human is present.

- Order of work: spec (`/koba:spec`) → human approval → `koba-run NNN` (implementation, verification, evidence, and the merge gate, all inside a worktree)
- Do not ask a human to confirm. There are three choices: "allowed", "not possible", and "record and stop"
- Inside a work branch (`koba/*`), you may freely edit, add dependencies, and commit. `koba-run` runs the merge gate, pushes the work branch, and opens the pull request after the agent finishes
- Changes reach main only through a pull request whose required checks (`koba / verify`, `koba / gate`) pass. A human approves by merging it. Do not run `git merge`, push to main, or force-push
- Pass/fail is decided by the exit code of `koba-verify`. The verification itself (`.koba/verify.sh`), `.koba/config.json`, `.claude/settings.json`, and approved specs cannot be changed
- When you cannot proceed, when a human fixed something, or when something slipped past verification, record it in `.koba/log/` with `/koba:record`
- Run one work item at a time. `koba-run NNN MMM` runs several approved specs one after another, each after the pull request of the one before it is merged; it never runs two at once
- Language: write repository content (code comments, docs, specs, records, commit messages) in English. User-facing docs also have a Japanese version (`*.ja.md`), kept in sync. Reply to a person in that person's language
