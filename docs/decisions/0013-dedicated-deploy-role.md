# 0013. GitHub Actions からのデプロイには、Dev のスタック専用のロールを使う

- 状態：採用
- 日付：2026-12-27

## 背景

CDK の bootstrap が作る deploy のロールは、アカウントのどの CloudFormation のスタックも操作できる。GitHub Actions の deploy 用のロールはこれを引き受けていて、`NiteruLab-Dev` だけにデプロイするという制限は、`scripts/cdk-deploy-ci.sh` にしかなかった（[0005](0005-deploy-with-actions.md)）。

実行ロールは [0011](0011-limit-deploy-permissions.md) で絞ったが、管理者だけが変えるはずのスタック（`NiteruLab-GitHubOidc` と、bootstrap の `CDKToolkit`）を CI から操作できることは変わらない。main へのマージで自動でデプロイする前に、制限を AWS の権限に移す。

## 判断

- `NiteruLab-GitHubOidc` のスタックに、`NiteruLab-CdkDeploy-Dev` のロールを足す。`NiteruLab-Dev` のデプロイでは、CDK がこのロールを引き受ける（`infra/bin/app.ts` の `deployRoleArn`）
- 引き受けられるのは、GitHub Actions の deploy 用のロールだけ
- できるのは、`NiteruLab-Dev` のスタックの変更セットを作って実行することと、そのために要る読み取り、bootstrap の実行ロールを CloudFormation に渡すことだけ
- GitHub Actions の deploy 用のロールには、bootstrap の deploy のロールの引き受けを明示的に拒否する
- スタックの削除と、削除保護の変更は入れない。普段のデプロイでは使わない。最初の作成に失敗したスタックを作り直すときなど、必要なときは管理者が行う
- ロールの名前は `NiteruLab-Dev-` で始めない。実行ロールはその名前のロールを変えられるので、CI が自分の権限を広げられてしまう
- 操作の一覧は、固定している CDK の CLI のソースと、Floci へのデプロイ（作成、更新、変更なし）で実際に呼ばれた API から選んだ。Floci には IAM の検査がないので、権限が足りることは本物の AWS で確かめた（2026-12-29、アプリの更新。変更セットの作成と実行、実行ロールの受け渡し）。リソースの追加と削除はまだ試していない

管理者が手元から `NiteruLab-Dev` をデプロイするときは、専用のロールを引き受けられないので、CDK の CLI が警告を出し、管理者自身の権限で続ける。

## 切り替えるとき

1. 管理者が `NiteruLab-GitHubOidc` をデプロイする。それまで Deploy は、ロールがないので失敗する
2. Deploy を起動する

切り替えた直後の Deploy が失敗しても、自動では前の版に戻せない（[0012](0012-roll-back-dev.md)）。前の版は、使えなくなった bootstrap のロールでデプロイしようとするため。一度成功すれば、次からは戻せる。

## 検討した案

### bootstrap のテンプレートを書き換えて、deploy のロールを絞る

- 利点：ロールが増えない
- 採用しない理由：CDK を更新するたびに、テンプレートの差分を取り込む必要がある

### bootstrap のロールに権限の境界を付ける

- 利点：bootstrap のオプションだけでできる
- 採用しない理由：deploy のロールだけに付ける方法がなく、すべてのロールに要る権限を 1 つの境界に書くことになる

### GitHub Actions の deploy 用のロールに、CloudFormation の権限を直接付ける

- 利点：ロールが増えず、前の版にもそのまま戻せる
- 採用しない理由：前の版に戻せるのは、ロールの引き受けに失敗しても CDK の CLI が元の権限で続ける動作による。設定と違う権限で動くことに頼りたくない。CloudFormation の権限が、e2e テストを含むジョブのすべての処理に渡る

## 見直すきっかけ

- CDK の CLI の更新で、デプロイに使う API が増える（権限が足りずに失敗する）
- Prod を作る（スタックごとにロールを分ける）
