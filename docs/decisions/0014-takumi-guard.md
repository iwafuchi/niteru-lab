# 0014. npm パッケージを、Takumi Guard を通して取得する

- 状態：採用
- 日付：2026-12-29

## 背景

npm のパッケージが乗っ取られて悪意のあるコードが入る攻撃に対し、公開から 7 日待つこと、インストール時のスクリプトを止めること、lockfile のハッシュで固定することで守っている（[dependencies.md](../dependencies.md)）。どれも、**悪意があると分かったパッケージを名指しで止める**ものではない。7 日を過ぎてから分かったものや、lockfile にすでに入っているものは、そのまま入る。

## 判断

- [Takumi Guard](https://shisho.dev/docs/t/guard/)（GMO Flatt Security）のプロキシ `https://npm.flatt.tech/` から取得する。悪意があると分かっている版は 403 になり、`pnpm install` が失敗する。止められていない版の本体は、Takumi Guard から転送されて npm の公式のレジストリから届く
- `pnpm-workspace.yaml` の `registry` に書く。手元、CI、Claude Code のどの `pnpm install` にも 1 か所で効く
- 登録もトークンも使わない（匿名、無料）。管理する秘密の値が増えず、フォークや Dependabot の PR でも同じに動く
- 今までの守りはどれも残す。Takumi Guard は上乗せで、すべての悪意のあるパッケージを見つけられるわけではない
- 設定が効いていることはテストで確かめる（`test/integration/npm-registry.test.ts`）。消えても install は成功してしまい、気づけないため

## 確認したこと

pnpm 12.18 と、このリポジトリの設定で確かめた（2026-12-29）。

- 今の lockfile のままインストールでき、lockfile は変わらない
- `minimumReleaseAge` が効く（公開から 7 日未満の版を選ばない）
- 公式の試験用パッケージ（`@panda-guard/test-malicious`）は、追加するときも、lockfile に書いてあるときも止まる
- キャッシュなしのインストールは、14.7 秒から 18.7 秒になった（1 回の計測）

## 受け入れること

- **依存するサービスが増える**。資料にはベータとあり、稼働率の保証は見つからなかった。止まっている間は、CI、デプロイ、前の版に戻す処理（[0012](0012-roll-back-dev.md)）の `pnpm install` も失敗する。外し方は [dependencies.md](../dependencies.md) に書く。届かないときに自動で公式のレジストリに切り替えることはしない。守りが黙って外れるため
- **取得するパッケージの名前と IP アドレスが、Takumi Guard に伝わる**。リポジトリは公開で、依存の一覧も公開されている
- **パッケージの情報（版の一覧、ハッシュ）を Takumi Guard から受け取る**。依存を足したり更新したりするときの lockfile のハッシュは、この情報から決まる。すでに lockfile にあるものは、中身が違えばハッシュの検証で止まる
- 守るのは npm のパッケージだけ。mise のツール、GitHub Actions、Docker のイメージは対象にならない

## 検討した案

### Socket Firewall Free

- `sfw pnpm install` のように、コマンドの前に付けて使う。pnpm 12.18 で、入る 137 件がすべて検査されることを確かめた
- 採用しない理由：
  - テレメトリーを止められず、端末の識別子や GitHub の組織名などが送られる
  - 内部エラーでも成功として終わる報告（[#61](https://github.com/SocketDev/sfw-free/issues/61)）と、pnpm が止まったままになる報告（[#37](https://github.com/SocketDev/sfw-free/issues/37)）が未解決
  - CI と手元のすべてのコマンドに付ける必要があり、付け忘れても気づけない

### Takumi Guard の公式の Action（`setup-takumi-guard-npm`）を使う

- 利点：Bot ID を使えば、取得の記録が残る
- 採用しない理由：効くのは CI だけで、外部の Action が増える。匿名なら、設定の 1 行と守りは変わらない

### 何も足さない

- 利点：外部のサービスに依存しない
- 採用しない理由：7 日を過ぎてから分かったものを止める手段がない。外すのも 1 行で済む

## 見直すきっかけ

- 障害で、CI やデプロイがたびたび止まる
- 匿名での利用が終わる、または有料になる
- pnpm や npm のレジストリが、同じ守りを標準で持つ
- Dependabot が、この設定のせいで更新の PR を作れない
