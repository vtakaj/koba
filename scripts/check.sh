#!/usr/bin/env bash
# koba 自体の検証。変更したら必ず通す。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

echo "== hook とコマンドのテスト"
node --test "tests/*.test.mjs"

echo "== プラグインの検証"
claude plugin validate --strict ./plugins/koba
claude plugin validate --strict .
