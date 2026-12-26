#!/usr/bin/env bash
# The setup that koba-run runs first in a new worktree. Write things like installing dependencies here.
# $KOBA_MAIN_DIR is the folder of the original repository.
# koba-run runs it a second time when the spec's work item patch changes a lock file: with only the patch's
# dependency files applied, and their paths in $KOBA_DEPS_FROM_PATCH (space-separated). When it is set, install from
# the lock file even if the dependencies look installed (npm ci, not a check that skips the install).
set -euo pipefail
