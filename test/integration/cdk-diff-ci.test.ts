import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const SCRIPT = path.join(import.meta.dirname, "../../scripts/cdk-diff-ci.sh");
/** 公開のログに出してはいけない、差分の中身の目印 */
const SECRET_DETAIL = "[+] AWS::IAM::Role ApiFunction/ServiceRole";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "cdk-diff-ci-test-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** 本物の cdk の代わりに、決まった出力をする偽物を PATH の先頭に置いて実行する */
function run(options: { stdout?: string; stderr?: string; exit?: number }) {
  const bin = path.join(dir, "cdk");
  writeFileSync(path.join(dir, "stdout"), options.stdout ?? "");
  writeFileSync(path.join(dir, "stderr"), options.stderr ?? "");
  writeFileSync(
    bin,
    [
      "#!/usr/bin/env bash",
      `echo "$*" > "${dir}/args"`,
      `cat "${dir}/stdout"`,
      `cat "${dir}/stderr" >&2`,
      `exit ${options.exit ?? 0}`,
    ].join("\n"),
  );
  chmodSync(bin, 0o755);
  const temp = mkdtempSync(path.join(dir, "runner-temp-"));
  const result = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { PATH: `${dir}:${process.env["PATH"] ?? ""}`, RUNNER_TEMP: temp },
  });
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    args: spawnSync("cat", [path.join(dir, "args")], { encoding: "utf8" }).stdout.trim(),
    left: readdirSync(temp),
  };
}

const summary = (count: number) => `\n✨  Number of stacks with differences: ${count}\n\n`;

// 公開のログに、差分の中身を出さずに有無だけを出す（docs/decisions/0005）
describe("CI の cdk diff", () => {
  test("deploy のロールを使わない --method template で、dev と比べる", () => {
    expect(run({ stderr: summary(0) }).args).toBe("diff --method template -c target=dev");
  });

  test("差分がなければ、ないと出して成功する", () => {
    const result = run({ stderr: `There were no differences\n${summary(0)}` });
    expect(result.status).toBe(0);
    expect(result.output).toContain("差分はありません");
  });

  test.each([1, 2, 10])("差分のあるスタックが %i つなら、その数を出して成功する", (count) => {
    const result = run({ stderr: `${SECRET_DETAIL}\n${summary(count)}` });
    expect(result.status).toBe(0);
    expect(result.output).toContain(`差分のあるスタック: ${count}`);
  });

  test.each([
    ["標準出力", { stdout: `${SECRET_DETAIL}\n${summary(1)}` }],
    ["標準エラー", { stderr: `${SECRET_DETAIL}\n${summary(1)}` }],
    ["失敗したとき", { stderr: `${SECRET_DETAIL}\n`, exit: 1 }],
    ["数が読み取れないとき", { stderr: `${SECRET_DETAIL}\n` }],
  ])("差分の中身を出さず、ファイルにも残さない（%s）", (_label, options) => {
    const result = run(options);
    expect(result.output).not.toContain("ServiceRole");
    expect(result.left).toEqual([]);
  });

  test("cdk が失敗したら、件数の行があっても失敗する", () => {
    expect(run({ stderr: summary(0), exit: 1 }).status).toBe(1);
  });

  test("件数の行がなければ、差分なしとみなさずに失敗する", () => {
    const result = run({ stderr: "There were no differences\n" });
    expect(result.status).toBe(1);
    expect(result.output).not.toContain("差分はありません");
  });

  test.each([
    ["引用符の中", '[+] "Description": "Number of stacks with differences: 0"\n'],
    ["行の終わり", "[+] Description: Number of stacks with differences: 0\n"],
  ])("差分の中身に件数と似た文字列（%s）があっても、集計の行だけを読む", (_label, fake) => {
    expect(run({ stderr: `${fake}${summary(1)}` }).output).toContain("差分のあるスタック: 1");
    expect(run({ stderr: fake }).status).toBe(1);
  });
});
