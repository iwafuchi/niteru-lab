# niteru-lab

[![CI](https://github.com/iwafuchi/niteru-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/iwafuchi/niteru-lab/actions/workflows/ci.yml)

歌詞などのフレーズと入力文が「似てる」かを判定する、学習用のアプリケーションです。

**主な目的は AWS CDK と GitHub Actions の学習**です。アプリ自体は小さく保ち、インフラのコード化・CI/CD・テストの整備に重点を置いています。想定するリクエストは少量です。

> [!NOTE]
> 個人の学習用リポジトリのため、Issue と Pull Request は受け付けていません。

## 仕組み

> [!NOTE]
> 以下の仕組みと構成は完成形を示しています。一部は実装中です。

入力文とフレーズを**読み（カナ）**にそろえてから比較します。表記ゆれ（漢字・かな・全角半角・空白）に左右されずに判定するためです。

1. **正規化**：NFKC 正規化のあと、空白と記号を取り除く（「あ い」と「あい」を同一視する）
2. **読みに変換**：kuromoji で形態素解析し、読み（カタカナ）を得る
3. **候補の絞り込み**：読みの文字 n-gram の Jaccard 係数で、似ているフレーズを上位だけ選ぶ。2 文字程度の短い入力は n-gram が不安定なため、1-gram も併用する
4. **最終判定**：上位の候補だけを外部 API（TypeSafe Jev）で判定し、類似度（0〜1）と関係（同一 / 言い換え / 無関係）を返す

計算の軽い n-gram で候補を絞ってから外部 API を呼ぶことで、API の呼び出し回数を抑えます。

## 構成

```mermaid
flowchart LR
  client[クライアント] -- "IAM 認証<br>(SigV4)" --> url[Lambda<br>Function URL]
  url --> lambda[Lambda<br>Hono + kuromoji]
  lambda --> s3[(S3<br>フレーズデータ)]
  lambda --> ssm[SSM Parameter Store<br>Jev の API キー]
  lambda --> jev[TypeSafe Jev]
```

| 要素       | 使用技術                                                           |
| ---------- | ------------------------------------------------------------------ |
| API        | TypeScript、[Hono](https://hono.dev/)（`@hono/aws-lambda`）        |
| 形態素解析 | [kuromoji.js](https://github.com/takuyaa/kuromoji.js)              |
| 実行環境   | AWS Lambda（Node.js 24）+ Function URL（IAM 認証のみ、非公開）     |
| データ     | S3（フレーズデータ）、SSM Parameter Store SecureString（API キー） |
| インフラ   | AWS CDK。Dev / Prod を同じ Stack の `stage` で切り替える           |
| CI/CD      | GitHub Actions。AWS への認証は OIDC                                |

費用と構成を小さく保つため、NAT Gateway・VPC エンドポイント・Secrets Manager は使いません。Lambda の同時実行数も制限します。

## 必要なもの

- [mise](https://mise.jdx.dev/)：Node.js・pnpm・betterleaks・shellcheck・lychee のバージョンを `mise.toml` と `mise.lock` で固定しています
- Docker：AWS のローカルエミュレーター（[Floci](https://floci.io/)）を動かすときに使います

## セットアップ

```bash
git clone https://github.com/iwafuchi/niteru-lab.git
cd niteru-lab
mise install
pnpm install
```

`pnpm install` の実行時に git hooks（lefthook）も設定されます。

## 使い方

ローカルで API を起動します。ファイルを変更すると自動で再起動します。

```bash
pnpm dev
```

```bash
curl -X POST http://localhost:3000/tokenize \
  -H 'content-type: application/json' \
  -d '{"text":"夜に駆ける"}'
```

```json
{
  "text": "夜に駆ける",
  "reading": "ヨルニカケル",
  "tokens": [
    { "surface": "夜", "reading": "ヨル", "pos": "名詞" },
    { "surface": "に", "reading": "ニ", "pos": "助詞" },
    { "surface": "駆ける", "reading": "カケル", "pos": "動詞" }
  ]
}
```

似ているフレーズを探します。

```bash
curl -X POST http://localhost:3000/search \
  -H 'content-type: application/json' \
  -d '{"text":"ねんねこよ"}'
```

```json
{
  "matches": [
    {
      "text": "ねんねこねんねこねんねこよ",
      "title": "揺籃のうた",
      "lyricist": "北原白秋",
      "similarity": 0.8
    }
  ]
}
```

### API

| メソッド | パス        | 内容                                                               |
| -------- | ----------- | ------------------------------------------------------------------ |
| `GET`    | `/health`   | 稼働確認。`{"status":"ok"}` を返す                                 |
| `POST`   | `/tokenize` | `text` を形態素解析し、読みと形態素の一覧を返す                    |
| `POST`   | `/search`   | `text` に読みが似ている歌詞のフレーズを、似ている順に最大 5 件返す |

`POST` のボディは JSON で、`content-type` に `application/json` を指定します。`text` は 1〜1000 文字で、空白や記号以外の文字か数字を 1 文字以上含む必要があります。文字数は見た目の 1 文字（書記素）単位で数えます。条件を満たさない場合は `400` と `{"error": "..."}` を返します。辞書にない語（英字など）は、表記をそのまま読みとして返します。数は助数詞に合わせて読みます（100年はヒャクネン、一本はイッポン、二人はフタリ）。対象と決め方は [0015](docs/decisions/0015-number-reading.md) にあります。

`POST /search` の `similarity` は読みの類似度で、0 より大きく 1 以下です。共通する部分がなければ、`matches` は空になります。関係のない文でも、読みが少し重なれば小さい値で返ります。探す対象は、著作権の切れた歌詞 10 曲です（[0018](docs/decisions/0018-public-domain-lyrics.md)）。

## 開発

| コマンド                                           | 内容                                                                                                                                                 |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                         | ローカルで API を起動（ポートは環境変数 `PORT`、既定は 3000）                                                                                        |
| `pnpm check`                                       | 整形の確認・Lint（コード、シェル、Markdown、リンク）・型チェック・依存の固定・テスト・`cdk synth`（と結果の検査）をまとめて実行（PR を作る前に通す） |
| `pnpm check:pins`                                  | 依存がバージョンとチェックサム（digest）で固定されているかを検査                                                                                     |
| `pnpm test`                                        | unit と integration のテストを実行                                                                                                                   |
| `pnpm test:unit` / `test:integration` / `test:e2e` | 層ごとにテストを実行                                                                                                                                 |
| `pnpm test:watch`                                  | 変更を検知してテストを再実行                                                                                                                         |
| `pnpm floci:up` / `floci:down`                     | ローカルの AWS エミュレーター（Floci）を起動 / 停止（Floci が起動した Lambda のコンテナも削除）                                                      |
| `pnpm floci:smoke`                                 | Floci を起動してデプロイし、API の応答と、Lambda 以外のコンテナが起動しないことを確かめて停止する（Floci が動いていたら実行しない）                  |
| `pnpm cdk:local <コマンド>`                        | CDK を Floci に向けて実行（例：`pnpm cdk:local deploy`）。認証情報は Floci 用のダミーに差し替える                                                    |
| `pnpm cdk:aws <コマンド>`                          | CDK を本物の AWS（Dev）に向けて実行。プロファイルは `AWS_PROFILE` で必ず指定する。Claude Code 用のプロファイルでは `synth`・`ls`・`diff` だけ        |
| `pnpm lint` / `lint:fix`                           | 型情報を使う Lint（oxlint）/ 自動修正                                                                                                                |
| `pnpm lint:md`                                     | Markdown の書き方の検査（markdownlint。見出しの段飛ばし、画像の説明文の抜けなど。整形は oxfmt に任せる）                                             |
| `pnpm lint:shell` / `lint:links`                   | シェルスクリプトの静的解析（shellcheck）/ Markdown の相対リンク切れの検査（lychee、外部には接続しない）                                              |
| `pnpm format` / `format:check`                     | 整形（oxfmt）/ 整形済みかの確認                                                                                                                      |
| `pnpm typecheck`                                   | 型チェック（TypeScript 7）                                                                                                                           |

### ローカルの AWS エミュレーター

[Floci](https://github.com/floci-io/floci) で S3・SSM・Lambda などをローカルで動かせます（選んだ理由は [docs/decisions/0002](docs/decisions/0002-local-aws-emulator.md)）。

```bash
pnpm floci:up
pnpm cdk:local bootstrap   # 起動するたびに 1 回
pnpm cdk:local deploy
pnpm floci:down
```

`deploy` の出力に Function URL が表示されます（例：`http://xxxx.lambda-url.ap-northeast-1.localhost:4566/`）。

```bash
curl -X POST http://xxxx.lambda-url.ap-northeast-1.localhost:4566/tokenize \
  -H 'content-type: application/json' -d '{"text":"夜に駆ける"}'
```

AWS CLI で Floci を操作するときは、接続先と認証情報を Floci 用にします。

```bash
export AWS_ENDPOINT_URL=http://127.0.0.1:4566 AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_DEFAULT_REGION=ap-northeast-1
aws lambda list-functions
```

起動からデプロイ、API の応答の確認、停止までをまとめて行うには `pnpm floci:smoke` を使います。

Floci は状態をメモリに持つため、停止するとデプロイしたものも bootstrap も消えます。IAM の認証と権限は検証されないため、それらは本物の AWS で確認します。コンテナイメージは使わないため、ECR は止めています（[docs/decisions/0003](docs/decisions/0003-floci-disable-ecr.md)）。

### 本物の AWS

手元からは IAM Identity Center の SSO で入ります。Claude Code には、`cdk diff` までの権限だけを渡します（判断の記録は [docs/decisions/0004](docs/decisions/0004-aws-access-sso.md)）。プロファイルは `~/.aws/config` に作り、リポジトリには置きません。

デプロイ先 `dev` には 2 つのスタックがあります。

| スタック               | 中身                                                                                                                                                                                                                                 | デプロイする人                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `NiteruLab-Dev`        | API（Lambda と Function URL）                                                                                                                                                                                                        | GitHub Actions（[docs/decisions/0005](docs/decisions/0005-deploy-with-actions.md)） |
| `NiteruLab-GitHubOidc` | GitHub Actions が OIDC で引き受けるロール（diff 用、deploy 用）、Dev のデプロイ専用のロール（[0013](docs/decisions/0013-dedicated-deploy-role.md)）、デプロイの権限の上限（[0011](docs/decisions/0011-limit-deploy-permissions.md)） | 管理者が手元からだけ。権限を変えるときも同じ                                        |

管理者の作業は、初回の準備と権限を変えるときだけです。

**`NiteruLab-GitHubOidc` をデプロイする前に**、GitHub の Settings → Environments で Environment `dev` を作り、Deployment branches を `main` だけにします。deploy 用のロールは「Environment `dev` からのトークン」を信頼するので、この制限がないと、どのブランチのワークフローからでも引き受けられます。

```bash
aws sso login --sso-session admin
AWS_PROFILE=AdministratorAccess pnpm cdk:aws bootstrap                   # アカウントとリージョンごとに 1 回
AWS_PROFILE=AdministratorAccess pnpm cdk:aws deploy NiteruLab-GitHubOidc # スタックの名前を必ず指定する
```

続けて、CloudFormation の実行ロールを管理者権限から絞ります。使うポリシーを上のスタックが作るので、この順番で行います。一度絞れば、引数なしで bootstrap し直しても保たれます。

```bash
AWS_PROFILE=AdministratorAccess pnpm cdk:aws bootstrap --cloudformation-execution-policies "arn:aws:iam::$(aws sts get-caller-identity --profile AdministratorAccess --query Account --output text):policy/NiteruLab-CfnExecution"
aws sso logout                                                          # 管理者のトークンを手元に残さない
```

GitHub Actions がロールの ARN を組み立てられるよう、アカウント ID を GitHub のシークレットに登録します（管理者でログインしている間に実行する。値は画面に出ません）。Dependabot の PR は別のシークレットを読むので、両方に登録します。

```bash
aws sts get-caller-identity --profile AdministratorAccess --query Account --output text | gh secret set AWS_ACCOUNT_ID
aws sts get-caller-identity --profile AdministratorAccess --query Account --output text | gh secret set AWS_ACCOUNT_ID --app dependabot
```

```bash
aws sso login --sso-session claude
AWS_PROFILE=NiteruLabClaudeDiff pnpm cdk:aws diff       # Claude Code が使う。--method template が付く
```

`NiteruLab-Dev` は、`main` へのマージで自動でデプロイします。ドキュメントやテストだけの変更では動きません（e2e テストの変更では動きます）。デプロイの後に、e2e テストで API が応答することも確かめます。公開のログには結果だけが出るので、デプロイの失敗の原因は CloudFormation のイベントで確かめます。

一時的な失敗のやり直しや、自動マージされた Dependabot の更新（デプロイは動きません）をすぐに入れたいときは、GitHub の Actions → Deploy → Run workflow か、次のコマンドで起動します。

```bash
gh workflow run deploy.yml --ref main
```

デプロイか e2e テストに失敗したら、最後に成功した版に自動で戻します（[docs/decisions/0012](docs/decisions/0012-roll-back-dev.md)）。戻せても実行は失敗のままなので、直す PR か取り消す PR を出します。次のコマンドで、わざと失敗させて戻す練習ができます。最後に成功した版と同じコミットでは戻す先がないので、ドキュメントだけの PR をマージした後など、`main` の先頭がまだデプロイされていないときに行います。ほかの Deploy が動いているか待っている間は起動しません（待っているデプロイが取り消され、その変更が Dev に入らないまま終わるため）。

```bash
gh workflow run deploy.yml --ref main -f drill=true
```

### 品質を保つ仕組み

同じ検査をローカルと CI の両方で実行します。ローカルの git hooks は `--no-verify` で飛ばせるため、CI が最終的なガードです。

| タイミング        | 検査                                                                                                                                                                                                              |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| コミット時        | 秘密情報と AWS のアカウント ID（betterleaks）、整形、Lint、コミットメッセージ（commitlint）                                                                                                                       |
| push 時           | 型チェック、テスト、`cdk synth`                                                                                                                                                                                   |
| PR を作る前       | `pnpm check`（整形の確認、Lint（コード、シェル、Markdown、リンク）、型チェック、依存の固定、テスト、`cdk synth`（cdk-nag を含む）と結果の検査）と、観点表によるセルフレビュー（[docs/review.md](docs/review.md)） |
| CI（PR・main）    | `pnpm check` と同じ検査、Floci での動作確認（`pnpm floci:smoke`。ドキュメントやテストだけの PR では省く）、秘密情報、コミットメッセージ。`main` へのマージには CI の成功が必須                                    |
| PR                | デプロイ済みの Dev との差分の有無（CDK diff）。`infra/`・`src/`・依存などが変わった PR だけで動き、必須ではない。中身は公開のログに出さない（[0005](docs/decisions/0005-deploy-with-actions.md)）                 |
| `main` へのマージ | `NiteruLab-Dev` のデプロイと、その後の e2e テスト（Deploy）。失敗したら最後に成功した版に戻す。ドキュメントなどだけの変更では動かない。手動でも起動できる                                                         |
| 毎日・PR          | 依存の脆弱性の確認（Security watch）。Dependabot が見ないツールとイメージ、Dependabot のアラート。PR では必須で、脆弱性が残っている間はマージできない                                                             |

### ディレクトリ構成

```text
src/
├─ app.ts         ルーティング（実行環境に依存しない）
├─ local.ts       ローカル開発用のエントリポイント
├─ lambda.ts      Lambda 用のエントリポイント
├─ normalize.ts   正規化（NFKC・小文字化・空白と記号の除去）
├─ tokenizer.ts   kuromoji による形態素解析
├─ reading.ts     比較用の読み（カタカナ）への変換と、2 つの文の比較
├─ numerals.ts    数と助数詞の読み
├─ search.ts      似ているフレーズの検索
├─ songs.json     歌詞のデータ（著作権の切れたもの）
├─ similarity.ts  読みの n-gram による類似度（Jaccard 係数）
└─ validation.ts  入力検証（zod）
infra/
├─ bin/app.ts     CDK アプリ（デプロイ先を選ぶ。判定は lib/targets.ts）
└─ lib/           スタックの定義（API と、GitHub Actions 用の OIDC のロール）
scripts/          Floci の停止と動作確認、CDK を Floci と本物の AWS に向ける実行、CI での AWS へのログイン・差分の確認・デプロイ・戻す先の選択、依存の固定と synth の結果の検査
test/
├─ unit/          純粋な関数のテスト
├─ integration/   辞書や HTTP 層を組み合わせたテスト
└─ e2e/           デプロイ済み環境へのテスト
docs/             規約と設計の判断の記録
```

### ルール

規約と設計の判断の記録は [docs/](docs/README.md) にまとめています。

- コミットメッセージ：[docs/commit.md](docs/commit.md)（Conventional Commits。本文に変更の理由と判断を書く）
- ブランチと PR：[docs/pull-request.md](docs/pull-request.md)
- セルフレビュー：[docs/review.md](docs/review.md)
- テスト：[docs/testing.md](docs/testing.md)（テストピラミッド。テストを仕様のガードとして書く）
- 依存関係：[docs/dependencies.md](docs/dependencies.md)（Dependabot、チェックサムによる固定）
- 設計の判断：[docs/decisions/](docs/decisions/README.md)
- 第三者の成果物の表示：[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
