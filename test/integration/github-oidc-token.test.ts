import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const SCRIPT = path.join(import.meta.dirname, "../../scripts/github-oidc-token.sh");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "github-oidc-token-test-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** 本物の curl の代わりに、GitHub の応答をまねる偽物を PATH の先頭に置いて実行する */
function run(response: string, exit = 0) {
  const curl = path.join(dir, "curl");
  writeFileSync(path.join(dir, "response"), response);
  writeFileSync(curl, `#!/usr/bin/env bash\ncat "${dir}/response"\nexit ${exit}\n`);
  chmodSync(curl, 0o755);
  const file = path.join(dir, "token");
  const result = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: {
      PATH: `${dir}:${process.env["PATH"] ?? ""}`,
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "request",
      ACTIONS_ID_TOKEN_REQUEST_URL: "https://example.com/?a=b",
      AWS_WEB_IDENTITY_TOKEN_FILE: file,
    },
  });
  return { status: result.status, stdout: result.stdout, file };
}

describe("GitHub の OIDC のトークンの取得", () => {
  test("トークンを伏せ字に登録し、自分だけが読めるファイルに書く", () => {
    const { status, stdout, file } = run('{"count":1,"value":"dummy.jwt"}');
    expect(status).toBe(0);
    expect(stdout).toBe("::add-mask::dummy.jwt\n");
    expect(readFileSync(file, "utf8")).toBe("dummy.jwt");
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  test("取り直すと、新しいトークンに置き換わる", () => {
    run('{"value":"old"}');
    expect(readFileSync(run('{"value":"new"}').file, "utf8")).toBe("new");
  });

  test.each([
    ["取得に失敗", "", 22],
    ["応答にトークンがない", "{}", 0],
  ])("%sしたら、ファイルを書かずに失敗する", (_label, response, exit) => {
    const { status, file } = run(response, exit);
    expect(status).not.toBe(0);
    expect(existsSync(file)).toBe(false);
  });
});
