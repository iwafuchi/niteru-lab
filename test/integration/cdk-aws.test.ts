import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const SCRIPT = path.join(import.meta.dirname, "../../scripts/cdk-aws.sh");
const ADMIN = "AdministratorAccess";
const CLAUDE = "NiteruLabClaudeDiff";

// 本物の cdk の代わりに、受け取った引数と環境変数を表示するだけの偽物を PATH の先頭に置く
let stubDir: string;
beforeAll(() => {
  stubDir = mkdtempSync(path.join(tmpdir(), "cdk-aws-test-"));
  const stub = path.join(stubDir, "cdk");
  writeFileSync(
    stub,
    [
      "#!/usr/bin/env bash",
      'echo "args=$*"',
      'echo "profile=${AWS_PROFILE:-}"',
      'echo "endpoint=${AWS_ENDPOINT_URL:-}"',
      'echo "key=${AWS_ACCESS_KEY_ID:-}"',
      'echo "region=${AWS_REGION:-}"',
    ].join("\n"),
  );
  chmodSync(stub, 0o755);
});
afterAll(() => rmSync(stubDir, { recursive: true, force: true }));

function cdkAws(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync("bash", [SCRIPT, ...args], {
    encoding: "utf8",
    env: { PATH: `${stubDir}:${process.env["PATH"] ?? ""}`, ...env },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("pnpm cdk:aws（CDK を本物の AWS に向けて実行する）", () => {
  test("プロファイルを指定しなければ、cdk を実行しない", () => {
    const result = cdkAws(["diff"]);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("AWS_PROFILE を指定してください");
  });

  test("デプロイ先を dev にし、リージョンを東京にして cdk を実行する", () => {
    const result = cdkAws(["bootstrap"], { AWS_PROFILE: ADMIN });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("args=bootstrap -c target=dev\n");
    expect(result.stdout).toContain(`profile=${ADMIN}\n`);
    expect(result.stdout).toContain("region=ap-northeast-1\n");
  });

  test("Floci 向けの接続先と、プロファイルより優先される認証情報を外す", () => {
    const result = cdkAws(["synth"], {
      AWS_PROFILE: ADMIN,
      AWS_ENDPOINT_URL: "http://127.0.0.1:4566",
      AWS_ACCESS_KEY_ID: "test",
      AWS_SECRET_ACCESS_KEY: "test",
      AWS_SESSION_TOKEN: "test",
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("endpoint=\n");
    expect(result.stdout).toContain("key=\n");
  });

  test.each([
    ["--profile", ["diff", "--profile", CLAUDE]],
    ["--profile=", ["diff", `--profile=${CLAUDE}`]],
    ["デプロイ先の context", ["deploy", "-c", "target=local"]],
    ["= でつないだ context", ["deploy", "--context=target=local"]],
  ])("%s で指定を上書きしようとしたら、cdk を実行しない", (_label, args) => {
    const result = cdkAws(args, { AWS_PROFILE: ADMIN });
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
  });

  describe("Claude Code 用のプロファイル", () => {
    test("diff は、deploy のロールを使わない --method template で実行する", () => {
      const result = cdkAws(["diff"], { AWS_PROFILE: CLAUDE });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("args=diff --method template -c target=dev\n");
    });

    test.each(["synth", "ls", "list"])("%s は実行できる", (command) => {
      const result = cdkAws([command], { AWS_PROFILE: CLAUDE });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(`args=${command} -c target=dev\n`);
    });

    test.each([["bootstrap"], ["deploy"], ["destroy"], ["gc"], ["import"], []])(
      "%s は実行しない（権限セットでも拒否されるが、先に分かりやすく止める）",
      (...args) => {
        const result = cdkAws(args, { AWS_PROFILE: CLAUDE });
        expect(result.status).toBe(2);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("Claude Code 用のプロファイルでは");
      },
    );

    test.each([
      ["--method change-set", ["diff", "--method", "change-set"]],
      ["--method=auto", ["diff", "--method=auto"]],
      ["-m", ["diff", "-m", "change-set"]],
      ["空白なしの -m", ["diff", "-mchange-set"]],
      ["--change-set", ["diff", "--change-set"]],
    ])("diff で %s を指定したら実行しない", (_label, args) => {
      const result = cdkAws(args, { AWS_PROFILE: CLAUDE });
      expect(result.status).toBe(2);
      expect(result.stdout).toBe("");
    });
  });
});
