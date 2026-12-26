# e2e テスト

デプロイ済みの Dev 環境（Lambda Function URL）に対して実行するテストです。本物の環境でしか確かめられないこと（IAM 認証、Lambda の初期化）だけを見ます。

- Deploy のワークフローが、デプロイの後に `pnpm test:e2e` で実行します。`pnpm test` では実行されません
- 環境変数 `CDK_OUTPUTS_FILE` に、`cdk deploy --outputs-file` で書いたファイルを指定します。API の URL をここから読みます
- AWS の一時的な認証情報と、Function URL を呼ぶ権限が必要です（`aws configure export-credentials` で取れるものを使います）。`curl` と AWS CLI も使います
- CI のログは公開なので、エラーに API の URL と認証情報を入れないようにしています（`dev-api.ts`。`test/integration/e2e-client.test.ts` で守っています）
