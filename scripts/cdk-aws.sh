#!/usr/bin/env bash
# CDK を本物の AWS（Dev）に向けて実行する。使うプロファイルは AWS_PROFILE で必ず指定する。
#   AWS_PROFILE=AdministratorAccess pnpm cdk:aws bootstrap   # bootstrap と deploy は管理者で
#   AWS_PROFILE=NiteruLabClaudeDiff pnpm cdk:aws diff         # Claude Code は diff まで
# 権限の範囲は IAM Identity Center の権限セットで決まる。ここでの検査は、取り違えを先に
# 分かりやすく止めるためのもの（docs/decisions/0004）
set -euo pipefail

CLAUDE_PROFILE=NiteruLabClaudeDiff

fail() {
  echo "$1" >&2
  exit 2
}

if [ -z "${AWS_PROFILE:-}" ]; then
  fail "AWS_PROFILE を指定してください（例：AWS_PROFILE=$CLAUDE_PROFILE pnpm cdk:aws diff）"
fi

# プロファイルとデプロイ先は、この入口でだけ決める
for arg in "$@"; do
  case "$arg" in
    --profile | --profile=* | *target=*)
      fail "プロファイルとデプロイ先は指定できません（AWS_PROFILE で指定してください）: $arg"
      ;;
  esac
done

# Floci 向けの接続先が残っていると、本物の AWS ではなく Floci に向かう。
# 環境変数の認証情報はプロファイルより優先されるため、残っていると別の権限で動く
unset AWS_ENDPOINT_URL AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN
export AWS_REGION=ap-northeast-1
export AWS_DEFAULT_REGION=ap-northeast-1

if [ "$AWS_PROFILE" = "$CLAUDE_PROFILE" ]; then
  case "${1:-}" in
    synth | ls | list) ;;
    diff)
      # 標準の diff は変更セットを作るため deploy のロールを使う。lookup のロールで済む方法に固定する
      for arg in "$@"; do
        case "$arg" in
          --method | --method=* | -m* | --change-set* | --no-change-set*) fail "Claude Code 用のプロファイルでは diff の方法を変えられません: $arg" ;;
        esac
      done
      set -- "$@" --method template
      ;;
    *)
      fail "Claude Code 用のプロファイルでは synth・ls・diff だけを実行できます: ${1:-（コマンドなし）}"
      ;;
  esac
fi

exec cdk "$@" -c target=dev
