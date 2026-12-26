import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const SCRIPT = path.join(import.meta.dirname, "../../scripts/rollback-target.sh");
const FAILED = "b".repeat(40);
const GOOD = "a".repeat(40);

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "rollback-target-test-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** 本物の gh の代わりに、引数を記録して sha を出す偽物を PATH の先頭に置いて実行する */
function run(sha: string, exit = 0) {
  const gh = path.join(dir, "gh");
  writeFileSync(
    gh,
    `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${dir}/args"\necho '${sha}'\nexit ${exit}\n`,
  );
  chmodSync(gh, 0o755);
  const output = path.join(dir, "github-output");
  writeFileSync(output, "");
  const result = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: {
      PATH: `${dir}:${process.env["PATH"] ?? ""}`,
      GITHUB_REPOSITORY: "owner/repo",
      GITHUB_SHA: FAILED,
      GITHUB_OUTPUT: output,
    },
  });
  return {
    status: result.status,
    stdout: result.stdout,
    output: readFileSync(output, "utf8"),
    args: readFileSync(path.join(dir, "args"), "utf8"),
  };
}

// デプロイか、その後の e2e テストに失敗したときに戻す版（docs/decisions/0012）
describe("戻す先の版", () => {
  test("main の Deploy のうち、最後に成功した実行のコミットを選ぶ", () => {
    const result = run(GOOD);
    expect(result.status).toBe(0);
    expect(result.output).toBe(`ref=${GOOD}\n`);
    expect(result.args).toContain(
      "repos/owner/repo/actions/workflows/deploy.yml/runs?branch=main&status=success&per_page=1\n",
    );
  });

  test("戻すことと、戻す先を、実行の結果に出す", () => {
    expect(run(GOOD).stdout).toMatch(/^::warning .*aaaaaaa に戻します/);
  });

  // 前に動いた版がいま失敗するなら、原因はコードではない。同じものを入れ直しても直らない
  test("最後に成功した版が、失敗した版と同じなら、戻さずに失敗する", () => {
    const result = run(FAILED);
    expect(result.status).toBe(1);
    expect(result.output).toBe("");
    expect(result.stdout).toContain("::error");
  });

  test.each([
    ["成功した実行がない", "", 0],
    ["応答がコミットの形ではない", "main", 0],
    ["GitHub への問い合わせに失敗した", GOOD, 1],
  ])("%sなら、戻す先を出さずに失敗する", (_label, sha, exit) => {
    const result = run(sha, exit);
    expect(result.status).toBe(1);
    expect(result.output).toBe("");
    expect(result.stdout).toContain("::error");
  });
});
