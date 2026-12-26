import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const ROOT = path.join(import.meta.dirname, "../..");
const TSX = path.join(ROOT, "node_modules/.bin/tsx");
const SCRIPT = path.join(ROOT, "scripts/dependabot-auto-merge.ts");
const RESERVED = { auto_merge: { merge_method: "rebase" } };
const NOT_RESERVED = { auto_merge: null };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "dependabot-auto-merge-guard-test-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function git(...args: string[]) {
  execFileSync("git", args, {
    cwd: path.join(dir, "repo"),
    stdio: "pipe",
    env: {
      PATH: process.env["PATH"],
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
}

function commitHono(version: string) {
  writeFileSync(
    path.join(dir, "repo/package.json"),
    JSON.stringify({ dependencies: { hono: version } }),
  );
  git("add", "package.json");
  git("commit", "-m", `hono ${version}`);
}

/**
 * hono を 4.13.18 から to に上げる PR のマージ用のコミットを作り、本物の gh の代わりに決まった応答を返す
 * 偽物を PATH の先頭に置いて、CI の Commit messages と同じ --guard で実行する
 */
function guard(to: string, pullRequest: unknown, ghExit = 0) {
  mkdirSync(path.join(dir, "repo"));
  git("init", "--initial-branch=main");
  commitHono("4.13.18");
  git("switch", "-c", "pr");
  commitHono(to);
  git("switch", "main");
  git("merge", "--no-ff", "-m", "merge", "pr");

  const commits = [
    {
      author: { login: "dependabot[bot]" },
      parents: [{}],
      commit: { verification: { verified: true } },
    },
  ];
  writeFileSync(path.join(dir, "pull.json"), JSON.stringify(pullRequest));
  writeFileSync(path.join(dir, "commits.json"), JSON.stringify(commits));
  const gh = path.join(dir, "gh");
  writeFileSync(
    gh,
    [
      "#!/usr/bin/env bash",
      `case "$*" in`,
      `  "api repos/owner/repo/pulls/1") cat "${dir}/pull.json"; exit ${ghExit} ;;`,
      `  "api repos/owner/repo/pulls/1/commits?per_page=100") cat "${dir}/commits.json" ;;`,
      "  *) exit 64 ;;",
      "esac",
    ].join("\n"),
  );
  chmodSync(gh, 0o755);
  return spawnSync(TSX, [SCRIPT, "--guard"], {
    cwd: path.join(dir, "repo"),
    encoding: "utf8",
    env: {
      PATH: `${dir}:${process.env["PATH"] ?? ""}`,
      GITHUB_REPOSITORY: "owner/repo",
      PR_NUMBER: "1",
      PR_AUTHOR: "dependabot[bot]",
    },
  });
}

// 予約の取り消しに失敗しても、判定していない版がマージされないようにする（docs/decisions/0006）
describe("必須のチェックでの、自動マージの予約の確認", () => {
  test("条件を満たさない版に予約が残っていたら、失敗してマージを止める", () => {
    const result = guard("5.0.0", RESERVED);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("マイナー・パッチ以外の更新がある: hono 4.13.18 → 5.0.0");
    expect(result.stdout).toContain("::error::条件を満たさない版に自動マージの予約が残っている");
  });

  test("条件を満たさない版でも、予約がなければ通す（人がマージできる）", () => {
    expect(guard("5.0.0", NOT_RESERVED).status).toBe(0);
  });

  test("条件を満たす版なら、予約があっても通す", () => {
    expect(guard("4.13.20", RESERVED).status).toBe(0);
  });

  test.each([
    ["GitHub への問い合わせに失敗した", NOT_RESERVED, 1],
    ["応答に予約の欄がなかった", {}, 0],
  ])("%sら、予約なしとみなさずに失敗する", (_label, pullRequest, exit) => {
    expect(guard("5.0.0", pullRequest, exit).status).toBe(1);
  });
});
