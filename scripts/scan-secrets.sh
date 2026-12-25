#!/usr/bin/env bash
# 認証情報と AWS のアカウント ID が含まれていないかを betterleaks で検査する（docs/decisions/0010）。
#   scripts/scan-secrets.sh staged          # ステージした差分（pre-commit フック）
#   scripts/scan-secrets.sh message <file>  # コミットメッセージ（commit-msg フック）
#   scripts/scan-secrets.sh history         # コミットの履歴すべて（CI）
# 見つかったら 1、検査できなければ 2 で終わる。
# betterleaks は設定を自動では読まず、付け忘れるとアカウント ID を検出しなくなるので、呼び出しをここにまとめる
set -euo pipefail

config=$(dirname "${BASH_SOURCE[0]}")/../.betterleaks.toml
# 見つけた認証情報を発行元に送って確かめる機能は使わない。環境変数でも有効にできるので、明示的に止める
flags=(--config "$config" --validate=false --analyze=false --redact --no-banner)

case "${1:-}" in
  staged)
    # 手元の git の設定（色、外部の差分ツールなど）で、差分の形が変わらないようにする
    git diff --cached --no-color --no-ext-diff --no-textconv | betterleaks stdin --git-diff "${flags[@]}"
    ;;
  message)
    betterleaks stdin "${flags[@]}" <"${2:?コミットメッセージのファイルを指定してください}"
    ;;
  history)
    betterleaks git . "${flags[@]}"
    ;;
  *)
    echo "使い方: scripts/scan-secrets.sh staged | message <file> | history" >&2
    exit 2
    ;;
esac
