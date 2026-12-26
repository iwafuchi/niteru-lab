#!/usr/bin/env bash
# GitHub Actions の OIDC のトークンを取り、AWS_WEB_IDENTITY_TOKEN_FILE のファイルに置く。
# ロールの引き受けは、このファイルを読む AWS SDK と AWS CLI に任せる。
# aws-actions/configure-aws-credentials は使わない。引き受けたロールの内部 ID（AROA で始まる）をログに出し、
# そこからアカウント ID を計算できるため（docs/decisions/0005）。
# トークンは数分で切れるので、時間のかかる処理の後では取り直す
set -euo pipefail

response=$(curl --silent --show-error --fail --retry 3 \
  --header "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
  "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com")
# 応答はトークンそのものなので、読み取れなかったときも表示しない
token=$(node -e '
  let value;
  try { value = JSON.parse(require("node:fs").readFileSync(0, "utf8")).value; } catch {}
  if (typeof value !== "string" || value === "") process.exit(1);
  process.stdout.write(value);
' <<<"$response") || {
  echo "::error title=OIDC::GitHub の応答から OIDC のトークンを読み取れませんでした"
  exit 1
}

echo "::add-mask::$token"
(umask 077 && printf '%s' "$token" >"$AWS_WEB_IDENTITY_TOKEN_FILE")
