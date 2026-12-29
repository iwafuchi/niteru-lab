#!/usr/bin/env bash
# 変わったファイルの一覧（1 行に 1 つ）を標準入力から受け取り、Floci での動作確認（pnpm floci:smoke）が
# 要るかを true / false で出力する。CI の Floci smoke test のジョブが使う。
# 関係しないと分かっているファイルだけが変わったときに限って false にし、それ以外は true にする。
# 一覧に漏れがあっても、検査が省かれる側には倒れないようにするため。
# 一覧は、Deploy を動かす条件（.github/workflows/deploy.yml の paths）とそろえる
set -euo pipefail

irrelevant() {
  case "$1" in
    # ドキュメント、テスト、Claude Code のスキル
    *.md | docs/* | test/* | .claude/*) return 0 ;;
    # 検査や開発用のツールの設定（デプロイしたものの動きには関わらない）
    .oxlintrc.json | .oxfmtrc.json | commitlint.config.ts | lefthook.yml | .lefthookrc) return 0 ;;
    lychee.toml | .markdownlint-cli2.jsonc | .betterleaks.toml | vitest.config.ts | .gitignore) return 0 ;;
    .github/dependabot.yml) return 0 ;;
  esac
  return 1
}

seen=false
# 最後の行に改行がなくても読む
while IFS= read -r file || [ -n "$file" ]; do
  [ -n "$file" ] || continue
  seen=true
  if ! irrelevant "$file"; then
    echo true
    exit 0
  fi
done

# 変わったファイルが分からないときは、念のため動かす
if [ "$seen" = false ]; then
  echo true
else
  echo false
fi
