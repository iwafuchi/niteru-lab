# 依存関係

## 追加するとき

- npm パッケージはバージョンを固定して追加する。[pnpm-workspace.yaml](../pnpm-workspace.yaml) の `saveExact: true` により、`pnpm add` は `^` や `~` を付けずに書き込む
- 公開から 7 日たっていないバージョンは、`minimumReleaseAge` により pnpm が選ばない（間接的な依存も含む）。pnpm はインストールのたびに lockfile もこの条件で検証するため、CI の `pnpm install --frozen-lockfile` でも違反は止まる。どうしても新しい版が必要なら、理由を書いて `minimumReleaseAgeExclude` に加える
- 完全に固定しない例外（今は `@types/node` だけ）は、[scripts/check-pins.ts](../scripts/check-pins.ts) の `RANGE_ALLOWED` に理由と一緒に書く
- インストール時にスクリプトを実行するパッケージ（postinstall など）は、pnpm が標準でブロックする。必要かどうかを判断し、[pnpm-workspace.yaml](../pnpm-workspace.yaml) の `allowBuilds` で許可・拒否を明示する
- mise で入れるツールは、`mise.toml` に書いてから `mise lock --platform linux-x64` でチェックサムを記録する（`locked = true` のため、`mise use` ではロックにないツールを入れられない）。配布物は、動く環境が glibc の版に縛られないものを選ぶ（例：lychee は gnu 版が glibc 2.38 以降を必要とするため、静的にリンクされた musl 版）。`mise.lock` と lychee の `asset_pattern` は linux-x64 だけを前提にしているため、ARM の環境（Apple Silicon、arm64 の CI）で動かすなら両方を見直す
- ワークフローの `uses:` を追加・変更したら `gh actions-lock` で `.github/workflows/actions.lock` を更新し、`gh actions-lock --verify` で確認する。lockfile は手で編集しない。CI（Lint / Format / Typecheck / Test のジョブ）でも `--verify` が動き、漏れや付け替えられたタグがあれば失敗する

## ライセンスの表示

[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) には、**このリポジトリに中身を含めたもの**を載せます。

- **載せる**：他の人のコード・表・データを写したり、書き換えて使ったりしたとき。先にライセンスを確かめ、使えないもの（ライセンスがない、このリポジトリに合わない条件があるなど）は入れない
- **載せない**：npm や mise で取得するもの。リポジトリには名前と版しかなく、ライセンス文は各パッケージに入っている

ライブラリを含めた成果物（Lambda のバンドル、コンテナのイメージなど）を**他の人に配るとき**は、含めたすべてのライブラリの表示が要ります。今は自分の AWS で動かすだけで、配っていません。配るようにするなら、kuromoji の辞書（IPADIC）の表示も忘れずに含めます。

## 取得先（Takumi Guard）

npm パッケージは、悪意があると分かっている版を止めるプロキシ [Takumi Guard](https://shisho.dev/docs/t/guard/) から取得します（[pnpm-workspace.yaml](../pnpm-workspace.yaml) の `registry`。理由は [0014](decisions/0014-takumi-guard.md)）。

- **`403 Forbidden` で失敗したら、そのパッケージは止められています**。下の方法で外して入れてはいけません。エラーに出るパッケージを調べ、使わないか、別の版にします
- **接続のエラーや 5xx で失敗したら、Takumi Guard の障害の可能性があります**。手元で急ぐときは、そのコマンドだけ公式のレジストリに切り替えます。7 日の待ちやハッシュの検証は、切り替えても効きます

  ```bash
  pnpm_config_registry=https://registry.npmjs.org/ pnpm install --frozen-lockfile
  ```

- 障害が長引いて CI やデプロイが止まるなら、`registry` の行とテスト（`test/integration/npm-registry.test.ts`）を外す PR を出します。直ったら戻します

止まることは、公式の試験用パッケージで確かめられます（失敗すれば正常です。試すときは、リポジトリの外のフォルダーで実行します）。

```bash
pnpm add @panda-guard/test-malicious --ignore-scripts --registry=https://npm.flatt.tech/
```

## 更新（Dependabot）

npm パッケージ、GitHub Actions、`compose.yaml` の Docker イメージは Dependabot が毎週月曜に更新の PR を作ります（設定は [.github/dependabot.yml](../.github/dependabot.yml)）。PR を確認してマージする手順は [dependabot.md](dependabot.md) を参照してください。

- 公開から 7 日以内のバージョンは避ける（`cooldown`）。乗っ取られたパッケージは短期間で取り下げられることが多いため
- マイナー・パッチ更新は 1 つの PR にまとめ、メジャー更新はパッケージごとに個別の PR になる
- コミットメッセージは `build(deps): bump ...` / `ci(deps): bump ...` の形式で自動生成されます。body には更新内容（リリースノートへのリンクなど）が入るので、そのまま受け入れます
- Dependabot の cooldown は更新する依存そのものにだけ効く。間接的な依存が公開 7 日以内の版に解決されると、CI の `pnpm install --frozen-lockfile` が `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` で失敗する。その場合は `minimumReleaseAgeExclude` で回避せず、7 日たってから Dependabot に作り直させる（PR の `@dependabot recreate`）
- `mise.toml` のツール（Node.js・pnpm・betterleaks・shellcheck・lychee）と、CI で版と sha256 を固定しているもの（mise 本体、gh-actions-lock）は Dependabot の対象外です。手動で更新します。mise のツールを更新するときに、あわせて新しい版を確かめます。公開から 7 日たった版を選ぶのは同じですが、公式の配布元によるセキュリティリリース（例：Node.js の Security release）は 7 日を待たずに取り込みます。チェックサムが公式の値（`SHASUMS256.txt` など）と一致することを確かめ、待たなかった理由をコミットメッセージに書きます

## 脆弱性の確認（Security watch）

Dependabot が見ない依存（mise のツール、CI に固定したバイナリ、Floci）と、Dependabot のアラート（すべての深刻度）を、毎日 9:00（日本時間）にワークフロー `Security watch` が確かめます（[0007](decisions/0007-security-watch.md)、[0017](decisions/0017-watch-all-severities.md)）。固定している版に影響する脆弱性があると失敗し、ワークフローを作った人に GitHub が知らせます。PR と main への push でも動く必須のチェックなので、**脆弱性が残っている間は、どの PR も main にマージできません**。直す PR を先にマージします。Dependabot のアラートは、検査する版の lockfile とワークフローに影響する版が残っているかで判定するので、直す PR はアラートが開いたままでも通ります。手元でも実行できます。

```bash
GH_TOKEN=$(gh auth token) pnpm exec tsx scripts/security-watch.ts
```

失敗したら、ログ（または実行の Summary）に出る「直った版」へ更新します。公式の配布元のセキュリティリリースは 7 日を待たずに取り込みます（上の「更新」の節）。

- 直った版がまだない、または影響しないと判断したものは、`.github/security-watch-ignore.json` に理由と期限を付けて書きます。期限を過ぎると再び失敗します。この一覧を変える PR は、人が確認します
- 一覧に載せたものは、GitHub の画面では閉じずに開いたままにします（閉じると、一覧と食い違います）。依存の更新で直ったら、ログに「当たらない無視がある」と出るので、一覧から外します

  ```json
  [
    {
      "id": "GHSA-xxxx-xxxx-xxxx",
      "reason": "直った版がまだない。影響する機能を使っていない",
      "until": "2026-12-31"
    }
  ]
  ```

- 新しいツールを mise や CI に足したら、`scripts/security-watch.ts` の `TOOLS` に、勧告が公開される GitHub のリポジトリと、対象のパッケージの名前を足します。足し忘れると、テストと毎日の確認が失敗します
- 勧告には、別のパッケージの範囲が混ざることがあります。`TOOLS` には、ツールごとに比べる対象（`packages`）と、関係ないと分かっているもの（`unrelated`。他の OS 向け、別のイメージ、版の番号が本体と違うライブラリ）を書きます。どちらにもない名前が勧告に出ると「知らないパッケージ名」として失敗します。上流が名前を変えたときに見落とさないためです（2026-12 に Floci の Maven のパッケージ名が変わり、勧告を見落としていた）。失敗したら勧告を読み、どちらかに足します。無視の一覧では消しません
- 公開リポジトリでは、60 日間動きがないと定期実行が自動で止まります。Actions の画面で `Security watch` が有効か、時々確かめます

## バージョンとチェックサムの固定

`pnpm check`（`pnpm check:pins`）が、package.json の依存が完全に固定されていること、`packageManager` に sha512 があること、`compose.yaml` のイメージに digest があることを検査します。

取得するものは、バージョンに加えてチェックサム（またはコミット SHA）で固定します（例外は下の「Lambda の実行環境のイメージ」だけ）。
同じバージョン番号のまま中身が差し替えられる攻撃を防ぐためです。

| 対象                                             | 固定する場所                                     | 更新の方法                                                                                                             |
| ------------------------------------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| npm パッケージ                                   | `pnpm-lock.yaml`（integrity）                    | Dependabot、または `pnpm add -E`                                                                                       |
| pnpm 本体                                        | `package.json` の `packageManager`（`+sha512.`） | 新しいバージョンの tarball の sha512 に書き換える                                                                      |
| Node.js・pnpm・betterleaks・shellcheck・lychee   | `mise.lock`（`mise.toml` で `locked = true`）    | `mise.toml` の範囲内なら `mise lock <tool> --bump --platform linux-x64`。範囲を変えるなら先に `mise.toml` を書き換える |
| mise 本体（CI）                                  | `ci.yml` の `version` と `sha256`                | リリースの `SHASUMS256.txt` から `linux-x64` のバイナリの値を写す                                                      |
| gh-actions-lock（CI での `actions.lock` の検証） | `ci.yml` の `VERSION` と `SHA256`                | リリース（immutable）の `linux-amd64` の digest を写す                                                                 |
| GitHub Actions                                   | `.github/workflows/actions.lock`（コミット SHA） | Dependabot（lockfile も同じ PR で更新される）。ワークフローに Action を追加したら `gh actions-lock`                    |
| Floci（ローカルの AWS エミュレーター）           | `compose.yaml` の `image`（タグと digest）       | Dependabot（`docker-compose`）                                                                                         |
| Lambda の実行環境のイメージ（ローカル）          | 固定しない（タグで取得）                         | 手動（下の「Lambda の実行環境のイメージ」）                                                                            |

### Lambda の実行環境のイメージ

Floci が Lambda を動かすイメージ（`public.ecr.aws/lambda/nodejs:24`）は、固定せずタグで取得します（理由は [0003](decisions/0003-floci-disable-ecr.md)）。Floci は手元に同じタグのイメージがあると取得を省くため、新しくするときは手動で取得します。

```bash
pnpm floci:down   # 起動中の Floci は古いイメージを使い続けるため、先に止める
docker pull public.ecr.aws/lambda/nodejs:24
pnpm floci:smoke  # 起動、bootstrap、deploy、応答の確認、停止
```
