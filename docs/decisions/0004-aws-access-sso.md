# 0004. 本物の AWS には IAM Identity Center で入り、Claude Code には diff までの権限だけを渡す

- 状態：採用
- 日付：2026-11-29

## 背景

本物の AWS へのデプロイを始めるにあたり、手元から AWS に入る方法を決める必要があった。開発には Claude Code を使い、Claude Code も AWS CLI や CDK を実行する。Claude Code に渡す権限は、作業に必要な範囲に絞りたい。

学習用の AWS アカウントは 1 つで、作成時は無料プランだった。

## 判断

### 認証

- 手元からは IAM Identity Center（組織のインスタンス、東京リージョン）の SSO で入る。長期のアクセスキーは作らない
- `~/.aws/config` には、Identity Center の**ユーザーごと**に `sso-session` を作り、プロファイルは「アカウント × 権限セット」ごとに作る。セッションは別のリポジトリでも使い回せる
- MFA は Identity Center の既定（サインインのたびに求める）のまま

| Identity Center のユーザー | `sso-session` | 権限セット                                | 使う人      |
| -------------------------- | ------------- | ----------------------------------------- | ----------- |
| 管理者                     | `admin`       | `AdministratorAccess`                     | 自分        |
| Claude Code 用             | `claude`      | `NiteruLabClaudeDiff`（下のポリシーだけ） | Claude Code |

### Claude Code の権限

- Claude Code 用に、**別の Identity Center ユーザー**を作る。SSO のトークンは、ユーザーに割り当てたすべての権限セットに使えるため、権限セットを分けるだけでは制限にならない
- Claude Code ができるのは **`cdk diff --method template` まで**。deploy は自分が行い、後で GitHub Actions（OIDC）に任せる
  - `cdk diff` は標準では変更セットを作るために deploy のロールを使う。deploy のロールは変更セットを実行できるので、Claude Code には渡さない
  - `--method template` は、CDK の bootstrap が作る lookup のロール（`ReadOnlyAccess` と、`kms:Decrypt` の拒否）を使う。SSM の SecureString に置く API キーは読めない。ただし `ReadOnlyAccess` なので、S3 のオブジェクト、CloudWatch Logs、ほとんどの設定は読める。Claude Code に読ませたくないデータは、この AWS アカウントに置かない
  - bootstrap のロールはアカウント内のどのプリンシパルからでも引き受けられる信頼関係なので、どれを引き受けられるかは権限セットの側で決める

`NiteruLabClaudeDiff` の権限セットには、次のインラインポリシーだけを付ける。

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AssumeCdkLookupRoleOnly",
      "Effect": "Allow",
      "Action": "sts:AssumeRole",
      "Resource": "arn:aws:iam::*:role/cdk-hnb659fds-lookup-role-*-ap-northeast-1"
    },
    {
      "Sid": "NeverDeploy",
      "Effect": "Deny",
      "Action": "sts:AssumeRole",
      "Resource": [
        "arn:aws:iam::*:role/cdk-hnb659fds-deploy-role-*",
        "arn:aws:iam::*:role/cdk-hnb659fds-cfn-exec-role-*",
        "arn:aws:iam::*:role/cdk-hnb659fds-file-publishing-role-*",
        "arn:aws:iam::*:role/cdk-hnb659fds-image-publishing-role-*"
      ]
    }
  ]
}
```

セッションの長さは 1 時間にする。ロール名の `hnb659fds` は、CDK の bootstrap の既定の qualifier。bootstrap で `--qualifier` を変えるときは、このポリシーも合わせて変える。

### 運用のルール

- Claude Code と作業している間は、`claude` のセッションでだけログインする
- 管理者でログインしたら、作業が終わったときに `aws sso logout` でトークンを消す（キャッシュされたすべてのトークンが消えるので、`aws sso login --sso-session claude` でログインし直す）
- Claude Code は自分と同じ OS ユーザーで動くため、管理者のトークンが手元に残っていれば、Claude Code からも届く。この制限は、上のルールを守ることが前提

### 費用

- Identity Center で組織を作ったため、アカウントは無料プランから有料プラン（従量課金）に自動で切り替わった。元には戻せない。無料プランは 6 か月で閉鎖されるため、続けるならいずれ切り替えが必要だった
- 切り替える前に AWS Budgets を 2 つ作った（ゼロ支出と、月次コスト）。どちらもクレジットと返金を除外して、クレジットで相殺されて通知が来ない状態を避ける
- 有料プランに基本料金はない。止まっている間の費用は、CDK の bootstrap が作る S3 のステージングバケットに積もるファイル程度の見込み

## 確認したこと（2026-11-29）

- Claude Code 用のプロファイルが `claude-dev` として動き、S3 と CloudFormation の一覧が拒否される
- deploy のロールの引き受けも拒否されたが、bootstrap の前でロールがまだないため、ポリシーで拒否されたことの確認にはならない
- 管理者のトークンを消した後、手元のトークンが `claude` だけになる

bootstrap の後（同日）に、次を確かめた。

- `AWS_PROFILE=NiteruLabClaudeDiff pnpm cdk:aws diff` が通る。lookup のロールを引き受けられなかったときの警告が出ないので、lookup のロールで動いている
- lookup のロールを引き受けられる。deploy・cfn-exec・file-publishing・image-publishing のロールは拒否される
- STS のエラーメッセージは、明示的な拒否と許可がないだけの場合を区別しない。そのため、IAM のポリシーシミュレーター（`aws iam simulate-principal-policy`、lookup のロールの読み取り権限で実行）で、4 つのロールがどれも `explicitDeny` になることを確かめた

## 検討した案

### IAM ユーザーとアクセスキー

- 採用しない理由：長期のアクセスキーを手元に置くことになる。漏れたときの影響が大きく、期限もない

### 1 人のユーザーに、管理者と Claude Code 用の権限セットを両方割り当てる

- 採用しない理由：SSO のトークンで両方の権限セットを使えるため、Claude Code 用のプロファイルを分けても、管理者の権限に届く

### Claude Code にも deploy を許し、CloudFormation の実行ロールを絞る

- bootstrap のときに `--cloudformation-execution-policies` で、実行ロールの権限を Lambda・S3・SSM などに絞る
- 採用しない理由：CDK のコードを書き換えて deploy すれば、絞った範囲の中では何でも作れる。権限を足すたびに bootstrap し直す手間もある。予定している「main へのマージで GitHub Actions がデプロイする」流れとも合わない

### Claude Code 用に別の OS ユーザーを用意する

- 利点：管理者のトークンに、ファイルの権限で届かなくなる
- 採用しない理由：学習用の環境としては手間が大きい。運用のルールで代える

### 作業用のメンバーアカウントを作る

- AWS は、組織の管理アカウントにはリソースを置かない構成を勧めている（管理アカウントには SCP が効かない）
- 採用しない理由：アカウントが 1 つの学習用の環境では、管理の手間に見合わない。必要になったら移す

## 見直すきっかけ

- 管理者のトークンが手元に残ったまま Claude Code と作業してしまう、などルールを守れないことが続く（別の OS ユーザーを検討する）
- Claude Code に deploy まで任せたくなる（実行ロールを絞る案を検討する）
- 別のリポジトリでも `claude` のセッションを使い、リポジトリごとに権限を分けたくなる（Claude Code 用のユーザーを分ける）
- 本番の環境を作る（作業用のメンバーアカウントに移す）
