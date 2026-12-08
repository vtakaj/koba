#!/usr/bin/env bash
# Verification of koba itself. Always make it pass after a change.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

echo "== hook and command tests"
node --test "tests/*.test.mjs"

echo "== plugin validation"
claude plugin validate --strict ./plugins/koba
claude plugin validate --strict .
