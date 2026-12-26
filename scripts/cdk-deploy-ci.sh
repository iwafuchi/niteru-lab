#!/usr/bin/env bash
# CI から、本物の AWS の Dev にデプロイする（docs/decisions/0005）。
# リポジトリは公開で Actions のログも誰でも読めるため、cdk の出力（API の URL や ARN が入る）は、
# 失敗したときも含めて表示しない。経過と失敗の原因は CloudFormation のイベントで確かめる
set -euo pipefail

# NiteruLab-GitHubOidc は管理者だけがデプロイするので、対象をこのスタックに限る。
# AWS の権限でも、ほかのスタックは更新できない（docs/decisions/0013）
STACK=NiteruLab-Dev
# API の URL が入る。後で動かす e2e テスト（pnpm test:e2e）が読む
: "${CDK_OUTPUTS_FILE:?スタックの出力を書くファイルを指定してください}"

log=$(mktemp -p "${RUNNER_TEMP:-${TMPDIR:-/tmp}}" cdk-deploy.XXXXXX)
trap 'rm -f "$log"' EXIT

# CI では確認に答えられないので、承認は求めない（人の承認は、手動の起動と PR のマージ）
if ! NO_COLOR=1 cdk deploy "$STACK" --exclusively --require-approval never --outputs-file "$CDK_OUTPUTS_FILE" \
  -c target=dev >"$log" 2>&1; then
  echo "::error title=cdk deploy::${STACK} のデプロイに失敗しました。原因は CloudFormation のイベントで確かめてください"
  exit 1
fi

if grep -qE "^ *✅ +${STACK} \(no changes\)$" "$log"; then
  echo "::notice title=cdk deploy::${STACK} に変更はありませんでした"
else
  echo "::notice title=cdk deploy::${STACK} をデプロイしました"
fi
