#!/usr/bin/env bash
# CI で、デプロイ済みの Dev とコードの差分の有無だけを出す（docs/decisions/0005）。
# リポジトリは公開で Actions のログも誰でも読めるため、cdk の出力は、失敗したときも含めて表示しない。
# 中身は手元で AWS_PROFILE=NiteruLabClaudeDiff pnpm cdk:aws diff を実行して確かめる
set -euo pipefail

log=$(mktemp -p "${RUNNER_TEMP:-${TMPDIR:-/tmp}}" cdk-diff.XXXXXX)
trap 'rm -f "$log"' EXIT

# 標準の diff は変更セットを作るため deploy のロールを使う。lookup のロールで済む方法に固定する
if ! NO_COLOR=1 cdk diff --method template -c target=dev >"$log" 2>&1; then
  echo "::error title=cdk diff::cdk diff に失敗しました。中身は公開のログに出さないので、手元で pnpm cdk:aws diff を実行して確かめてください"
  exit 1
fi

# 差分の中身に同じ文字列があっても拾わないよう、行全体が集計の形のものだけを読む
count=$(sed -nE 's/^✨ +Number of stacks with differences: ([0-9]+)$/\1/p' "$log" | tail -n 1)

case "$count" in
  "")
    # CDK の更新で文言が変わったときに、差分なしと取り違えない
    echo "::error title=cdk diff::cdk diff の出力から、差分のあるスタックの数を読み取れませんでした"
    exit 1
    ;;
  0) echo "::notice title=cdk diff::デプロイ済みの Dev との差分はありません" ;;
  *) echo "::notice title=cdk diff::差分のあるスタック: ${count}。中身は手元で pnpm cdk:aws diff を実行して確かめてください" ;;
esac
