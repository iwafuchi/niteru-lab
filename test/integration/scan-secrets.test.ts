import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";

const ROOT = path.join(import.meta.dirname, "../..");
const CONFIG = path.join(ROOT, ".betterleaks.toml");
const SCRIPT = path.join(ROOT, "scripts/scan-secrets.sh");

// 本物らしいアカウント ID やキーをファイルに直接書くと、このファイル自体が betterleaks に
// 検出されるため、実行時に組み立てる
const ACCOUNT_ID = ["1234", "5678", "9012"].join("");
const ACCESS_KEY_ID = ["AKIA", "Z3MSJV4WWNKWW5FG"].join("");
// Floci のダミーのアカウント（本物ではないので検出しない）
const LOCAL_ACCOUNT_ID = "000000000000";

const reportSchema = z.object({ findings: z.array(z.looseObject({ rule_id: z.string() })) });

/** betterleaks に文字列を渡し、検出したルールの ID を返す */
function scan(text: string): string[] {
  const result = spawnSync(
    "betterleaks",
    ["stdin", "--config", CONFIG, "--validate=false", "--analyze=false", "--silent", "-o", "-"],
    { input: text, encoding: "utf8" },
  );
  if (result.error) throw result.error;
  // 何も検出しなければ終了コード 0、検出すれば 1。それ以外は設定の誤りなど
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`betterleaks が失敗しました（${result.status}）:\n${result.stderr}`);
  }
  return reportSchema.parse(JSON.parse(result.stdout)).findings.map((f) => f.rule_id);
}

describe("betterleaks で AWS のアカウント ID を検出する", () => {
  describe("検出する", () => {
    test.each([
      ["ARN の中", `arn:aws:iam::${ACCOUNT_ID}:role/deployer`],
      ["CDK の env", `env: { account: "${ACCOUNT_ID}", region: "ap-northeast-1" }`],
      ["環境変数", `AWS_ACCOUNT_ID=${ACCOUNT_ID}`],
      ["JSON のキー", `{ "accountId": "${ACCOUNT_ID}" }`],
      ["cdk bootstrap の環境指定", `cdk bootstrap aws://${ACCOUNT_ID}/ap-northeast-1`],
      ["CDK の標準の環境変数", `CDK_DEFAULT_ACCOUNT=${ACCOUNT_ID}`],
      ["ハイフン区切りのキー", `account-id: ${ACCOUNT_ID}`],
      ["コマンドの引数", `aws organizations describe-account --account ${ACCOUNT_ID}`],
      ["CDK の bootstrap のバケット名", `cdk-hnb659fds-assets-${ACCOUNT_ID}-ap-northeast-1`],
      ["CDK の bootstrap のロール名", `cdk-hnb659fds-deploy-role-${ACCOUNT_ID}-ap-northeast-1`],
    ])("%sのアカウント ID", (_label, text) => {
      expect(scan(text)).toEqual(["aws-account-id"]);
    });

    test("ECR のレジストリのホスト名にあるアカウント ID", () => {
      expect(scan(`${ACCOUNT_ID}.dkr.ecr.ap-northeast-1.amazonaws.com/niteru-lab`)).toEqual([
        "aws-account-id-ecr",
      ]);
    });
  });

  describe("検出しない", () => {
    test.each([
      ["ARN の中", `arn:aws:iam::${LOCAL_ACCOUNT_ID}:role/deployer`],
      ["CDK の env", `env: { account: "${LOCAL_ACCOUNT_ID}", region: "ap-northeast-1" }`],
      ["cdk bootstrap の環境指定", `cdk bootstrap aws://${LOCAL_ACCOUNT_ID}/ap-northeast-1`],
      ["ECR のホスト名", `${LOCAL_ACCOUNT_ID}.dkr.ecr.ap-northeast-1.amazonaws.com/niteru-lab`],
    ])("Floci のダミーのアカウント（%s）", (_label, text) => {
      expect(scan(text)).toEqual([]);
    });

    test.each([
      ["アカウントと関係のない 12 桁の数字", `timestamp: ${ACCOUNT_ID}`],
      ["account の近くにある 13 桁の数字", `account: "${ACCOUNT_ID}3"`],
      ["account の近くにある 11 桁の数字", `account: "${ACCOUNT_ID.slice(1)}"`],
    ])("%s", (_label, text) => {
      expect(scan(text)).toEqual([]);
    });
  });

  test("betterleaks の標準のルールも引き続き使う（アクセスキー ID を検出する）", () => {
    expect(scan(`aws_access_key_id = ${ACCESS_KEY_ID}`)).toContain("aws-access-token");
  });
});

// git のフックから実行されると GIT_DIR などが渡り、このリポジトリを触ってしまうので外す
function cleanEnv(extra: Record<string, string> = {}) {
  const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"));
  return { ...Object.fromEntries(inherited), ...extra };
}

describe("scripts/scan-secrets.sh（フックと CI から使う）", () => {
  const LEAK = `AWS_ACCOUNT_ID=${ACCOUNT_ID}\n`;
  let repo: string;

  function git(...args: string[]) {
    const result = spawnSync("git", args, { cwd: repo, encoding: "utf8", env: cleanEnv() });
    if (result.status !== 0) throw new Error(result.stderr);
  }
  function run(args: string[], env: Record<string, string> = {}) {
    const result = spawnSync("bash", [SCRIPT, ...args], {
      cwd: repo,
      encoding: "utf8",
      env: cleanEnv(env),
    });
    return { status: result.status, output: result.stdout + result.stderr };
  }
  function write(content: string, file = "config.txt") {
    writeFileSync(path.join(repo, file), content);
    git("add", "--all");
  }
  const commit = () =>
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--quiet", "-m", "test");

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "scan-secrets-test-"));
    git("init", "--quiet");
    write("最初のファイル\n", "first.txt");
    commit();
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  test("staged：ステージした差分のアカウント ID を見つけ、値は伏せて表示する", () => {
    write(LEAK);
    const result = run(["staged"]);
    expect(result.status).toBe(1);
    expect(result.output).toContain("aws-account-id");
    expect(result.output).not.toContain(ACCOUNT_ID);
    // 値のハッシュも出さない。12 桁の数字は総当たりで元に戻せる
    expect(result.output).not.toContain("fingerprint");
  });

  test("staged：問題のない差分と、空の差分は通す", () => {
    expect(run(["staged"]).status).toBe(0);
    write("region = ap-northeast-1\n");
    expect(run(["staged"]).status).toBe(0);
  });

  test("staged：git の設定で外部の差分ツールを使っていても見つける", () => {
    // 何も出力しないツール。使われると、空の差分を検査して通してしまう
    git("config", "diff.external", "true");
    write(LEAK);
    expect(run(["staged"]).status).toBe(1);
  });

  test("staged：差分を取れないときは、通したことにせず失敗する", () => {
    write(LEAK);
    rmSync(path.join(repo, ".git"), { recursive: true });
    expect(run(["staged"]).status).not.toBe(0);
  });

  test("staged：前からある値を消す変更は止めない", () => {
    write(LEAK);
    commit();
    write("消した\n");
    expect(run(["staged"]).status).toBe(0);
  });

  test("message：コミットメッセージのアカウント ID を見つける", () => {
    const file = path.join(repo, "message.txt");
    writeFileSync(file, `fix: 直す\n\narn:aws:iam::${ACCOUNT_ID}:role/x を使う\n`);
    expect(run(["message", file]).status).toBe(1);
    writeFileSync(file, "fix: 直す\n");
    expect(run(["message", file]).status).toBe(0);
  });

  test("history：後のコミットで消した値も見つける", () => {
    expect(run(["history"]).status).toBe(0);
    write(LEAK);
    commit();
    write("消した\n");
    commit();
    expect(run(["history"]).status).toBe(1);
  });

  test("使い方が違うときは、通したことにせず失敗する", () => {
    expect(run([]).status).toBe(2);
    expect(run(["unknown"]).status).toBe(2);
    expect(run(["message"]).status).not.toBe(0);
    expect(run(["message", "ない.txt"]).status).not.toBe(0);
  });

  test("見つけた認証情報を外部に送る機能を、環境変数で有効にされていても止める", () => {
    const stub = path.join(repo, "betterleaks");
    writeFileSync(stub, `#!/usr/bin/env bash\necho "$*" >> "${repo}/args"\n`);
    chmodSync(stub, 0o755);
    const env = {
      PATH: `${repo}:${process.env["PATH"] ?? ""}`,
      BETTERLEAKS_VALIDATE: "true",
      BETTERLEAKS_ANALYZE: "true",
    };
    for (const args of [["staged"], ["message", stub], ["history"]]) run(args, env);
    const calls = readFileSync(path.join(repo, "args"), "utf8").trim().split("\n");
    expect(calls).toHaveLength(3);
    for (const call of calls) expect(call).toContain("--validate=false --analyze=false");
  });
});
