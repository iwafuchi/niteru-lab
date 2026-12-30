# 設計の判断の記録

設計や技術選定で判断したことを、1 件 1 ファイルで残します（ADR：Architecture Decision Record の形式）。
コミットメッセージは変更ごとの理由を、ここは後の工程でも参照し続ける判断を扱います。

## 書き方

- ファイル名は `NNNN-<内容>.md`（例：`0001-input-validation.md`）。番号は連番
- 一度書いた記録は基本的に書き換えない。判断が変わったら新しい記録を追加し、古い記録の状態を「置き換え済み（NNNN）」にする
- 次の見出しで書く

```markdown
# NNNN. タイトル

- 状態：採用 / 置き換え済み（NNNN） / 廃止
- 日付：YYYY-MM-DD

## 背景

なぜ判断が必要になったか。

## 判断

何に決めたか。

## 検討した案

採用しなかった案と、その理由。

## 見直すきっかけ

どうなったらこの判断を見直すか。
```

## 一覧

| 番号                                     | タイトル                                                                               | 状態 |
| ---------------------------------------- | -------------------------------------------------------------------------------------- | ---- |
| [0001](0001-input-validation.md)         | 入力検証は zod で書き、OpenAPI と zod-validator は使わない                             | 採用 |
| [0002](0002-local-aws-emulator.md)       | ローカルの AWS エミュレーターに Floci を使う                                           | 採用 |
| [0003](0003-floci-disable-ecr.md)        | Floci の ECR を止める                                                                  | 採用 |
| [0004](0004-aws-access-sso.md)           | 本物の AWS には IAM Identity Center で入り、Claude Code には diff までの権限だけを渡す | 採用 |
| [0005](0005-deploy-with-actions.md)      | 本物の AWS へのデプロイは GitHub Actions（OIDC）で行う                                 | 採用 |
| [0006](0006-dependabot-auto-merge.md)    | Dependabot の npm と Docker のマイナー・パッチ更新を自動でマージする                   | 採用 |
| [0007](0007-security-watch.md)           | Dependabot が見ない依存の脆弱性を、毎日の確認で知る                                    | 採用 |
| [0008](0008-github-security-features.md) | GitHub のシークレットスキャン・非公開の脆弱性報告・CodeQL を有効にする                 | 採用 |
| [0009](0009-cdk-nag.md)                  | cdk-nag で、AWS の推奨から外れた設定を synth のときに止める                            | 採用 |
| [0010](0010-betterleaks.md)              | 秘密情報の検査を gitleaks から betterleaks に置き換える                                | 採用 |
| [0011](0011-limit-deploy-permissions.md) | 自動デプロイの前に、CloudFormation の実行ロールの権限を絞る                            | 採用 |
| [0012](0012-roll-back-dev.md)            | Dev のデプロイに失敗したら、最後に成功した版に自動で戻す                               | 採用 |
| [0013](0013-dedicated-deploy-role.md)    | GitHub Actions からのデプロイには、Dev のスタック専用のロールを使う                    | 採用 |
| [0014](0014-takumi-guard.md)             | npm パッケージを、Takumi Guard を通して取得する                                        | 採用 |
| [0015](0015-number-reading.md)           | 数の読みは、よく出る助数詞の規則を自分で書く                                           | 採用 |
| [0016](0016-markdownlint.md)             | Markdown の書き方を markdownlint で検査する                                            | 採用 |
| [0017](0017-watch-all-severities.md)     | Security watch の対象を、すべての深刻度のアラートに広げる                              | 採用 |
| [0018](0018-public-domain-lyrics.md)     | 検索する歌詞は、著作権の切れたものをリポジトリに置く                                   | 採用 |
