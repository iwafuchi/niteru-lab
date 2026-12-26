import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const SCRIPT = path.join(import.meta.dirname, "../../scripts/cdk-deploy-ci.sh");
/** 公開のログに出してはいけない、cdk deploy の出力の例 */
const DETAIL = [
  "NiteruLab-Dev.FunctionUrl = https://example.lambda-url.ap-northeast-1.on.aws/",
  "Stack ARN:",
  "arn:aws:cloudformation:ap-northeast-1:000000000000:stack/NiteruLab-Dev/example",
].join("\n");
const LEAK = /lambda-url|arn:aws/;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "cdk-deploy-ci-test-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** 本物の cdk の代わりに、標準出力と標準エラーに同じものを出す偽物を PATH の先頭に置いて実行する */
function run(
  output: string,
  exit = 0,
  extra: Record<string, string> = { CDK_OUTPUTS_FILE: "o.json" },
) {
  const bin = path.join(dir, "cdk");
  writeFileSync(path.join(dir, "output"), output);
  writeFileSync(
    bin,
    [
      "#!/usr/bin/env bash",
      `echo "$*" >> "${dir}/args"`,
      `cat "${dir}/output"`,
      `cat "${dir}/output" >&2`,
      `exit ${exit}`,
    ].join("\n"),
  );
  chmodSync(bin, 0o755);
  const temp = mkdtempSync(path.join(dir, "runner-temp-"));
  const result = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { PATH: `${dir}:${process.env["PATH"] ?? ""}`, RUNNER_TEMP: temp, ...extra },
  });
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    args: existsSync(path.join(dir, "args"))
      ? readFileSync(path.join(dir, "args"), "utf8").trim()
      : undefined,
    left: readdirSync(temp),
  };
}

// 公開のログに、API の URL や ARN を出さずに結果だけを出す（docs/decisions/0005）
describe("CI の cdk deploy", () => {
  // deploy 用のロールは NiteruLab-GitHubOidc も更新できてしまうので、対象をここで守る
  test("NiteruLab-Dev だけを、確認を待たずにデプロイする", () => {
    expect(run(DETAIL).args).toBe(
      "deploy NiteruLab-Dev --exclusively --require-approval never --outputs-file o.json -c target=dev",
    );
  });

  test("e2e テストに渡す出力ファイルの指定がなければ、デプロイせずに失敗する", () => {
    const result = run(DETAIL, 0, {});
    expect(result.status).not.toBe(0);
    expect(result.args).toBeUndefined();
  });

  test("成功したら、成功と出す", () => {
    const result = run(`\n ✅  NiteruLab-Dev\n\n${DETAIL}\n`);
    expect(result.status).toBe(0);
    expect(result.output).toContain("NiteruLab-Dev をデプロイしました");
  });

  test("変更がなければ、変更なしと出す", () => {
    const result = run(`\n ✅  NiteruLab-Dev (no changes)\n\n${DETAIL}\n`);
    expect(result.status).toBe(0);
    expect(result.output).toContain("変更はありませんでした");
  });

  test("cdk が失敗したら、失敗する", () => {
    const result = run(`${DETAIL}\n`, 1);
    expect(result.status).toBe(1);
    expect(result.output).toContain("::error");
    expect(result.output).not.toContain("デプロイしました");
  });

  test.each([
    ["成功", 0],
    ["失敗", 1],
  ])("cdk の出力を表示せず、ファイルにも残さない（%s）", (_label, exit) => {
    const result = run(`${DETAIL}\n`, exit);
    expect(result.output).not.toMatch(LEAK);
    expect(result.left).toEqual([]);
  });
});
