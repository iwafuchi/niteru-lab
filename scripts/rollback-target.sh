#!/usr/bin/env bash
# デプロイか、その後の e2e テストに失敗したときに、Dev を戻す先のコミットを選ぶ（docs/decisions/0012）。
# main の Deploy のうち、最後に成功した（e2e テストまで通った）実行のコミットを GITHUB_OUTPUT に書く
set -euo pipefail

fail() {
  echo "::error title=rollback::$1。Dev は失敗した版のままの可能性があります"
  exit 1
}

target=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/deploy.yml/runs?branch=main&status=success&per_page=1" \
  --jq '.workflow_runs[0].head_sha // empty') || fail "Deploy の実行の一覧を取れませんでした"
[[ "$target" =~ ^[0-9a-f]{40}$ ]] || fail "前に成功した Deploy が見つからないので、戻せません"
# 前に動いた版がいま失敗するなら、原因はコードではない。同じものを入れ直しても直らない
[ "$target" != "$GITHUB_SHA" ] || fail "最後に成功した版と同じ版で失敗したので、戻しても直りません"

echo "::warning title=rollback::デプロイか e2e テストに失敗したので、最後に成功した版 ${target:0:7} に戻します"
echo "ref=$target" >>"$GITHUB_OUTPUT"
