import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { callSigned, callUnsigned, devApiUrl } from "../e2e/dev-api";

const URL_TEXT = "https://abc123.lambda-url.ap-northeast-1.on.aws/";
const CREDENTIALS = {
  AccessKeyId: "test-id",
  SecretAccessKey: "test-key",
  SessionToken: "test-token",
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "e2e-client-test-"));
  vi.stubEnv("PATH", `${dir}:${process.env["PATH"] ?? ""}`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

/** 本物のコマンドの代わりに、引数と標準入力を記録して output を出す偽物を PATH の先頭に置く */
function fake(command: string, output: string, exit = 0) {
  writeFileSync(path.join(dir, `${command}.out`), output);
  const file = path.join(dir, command);
  writeFileSync(
    file,
    [
      "#!/usr/bin/env bash",
      `printf '%s\\n' "$@" > "${dir}/${command}.args"`,
      `cat > "${dir}/${command}.stdin"`,
      `cat "${dir}/${command}.out"`,
      `cat "${dir}/${command}.out" >&2`,
      `exit ${exit}`,
    ].join("\n"),
  );
  chmodSync(file, 0o755);
}
const recorded = (name: string) => readFileSync(path.join(dir, name), "utf8");

function messageOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    return String(error);
  }
  throw new Error("失敗しなかった");
}

describe("デプロイの出力から Dev の API の URL を取り出す", () => {
  test("NiteruLab-Dev の FunctionUrl を返す", () => {
    expect(devApiUrl({ "NiteruLab-Dev": { FunctionUrl: URL_TEXT } }).href).toBe(URL_TEXT);
  });

  test.each([
    ["出力が空", {}],
    ["別のスタックだけ", { Other: { FunctionUrl: URL_TEXT } }],
    ["http", { "NiteruLab-Dev": { FunctionUrl: URL_TEXT.replace("https", "http") } }],
    [
      "Function URL に見える別のホスト",
      {
        "NiteruLab-Dev": {
          FunctionUrl: "https://abc123.lambda-url.ap-northeast-1.on.aws.example.com/",
        },
      },
    ],
    [
      "別のリージョン",
      { "NiteruLab-Dev": { FunctionUrl: URL_TEXT.replace("ap-northeast-1", "us-east-1") } },
    ],
  ])("%sなら、署名を送らないよう失敗し、URL は表示しない", (_label, outputs) => {
    expect(messageOf(() => devApiUrl(outputs))).toMatch(/FunctionUrl/);
    expect(messageOf(() => devApiUrl(outputs))).not.toContain("abc123");
  });
});

describe("e2e テストの API の呼び出し", () => {
  const base = new URL(URL_TEXT);

  test("認証情報は、引数に出さず標準入力で curl に渡す", () => {
    fake("aws", JSON.stringify(CREDENTIALS));
    fake("curl", '{"status":"ok"}\n200');
    expect(callSigned(base, "tokenize", { text: "夜" })).toEqual({
      status: 200,
      body: { status: "ok" },
    });
    expect(recorded("curl.stdin")).toContain('user = "test-id:test-key"');
    expect(recorded("curl.stdin")).toContain('header = "x-amz-security-token: test-token"');
    expect(recorded("curl.stdin")).toContain(`url = "${URL_TEXT}tokenize"`);
    expect(recorded("curl.args")).toBe('--config\n-\n--json\n{"text":"夜"}\n');
  });

  test("JSON でない応答も、ステータスコードと内容を返す", () => {
    fake("aws", JSON.stringify(CREDENTIALS));
    fake("curl", "Internal Server Error\n502");
    expect(callSigned(base, "health")).toEqual({ status: 502, body: "Internal Server Error" });
  });

  // 公開のログに出るのは、エラーのメッセージ
  test.each([
    ["curl が失敗", CREDENTIALS, 6],
    ["認証情報の項目が足りない", { AccessKeyId: "test-id", SecretAccessKey: "test-key" }, 0],
  ])("%sしたら、URL も認証情報も出さずに失敗する", (_label, credentials, exit) => {
    fake("aws", JSON.stringify(credentials));
    fake("curl", `Could not resolve host: ${base.hostname}`, exit);
    expect(messageOf(() => callSigned(base, "health"))).not.toMatch(/abc123|test-(id|key|token)/);
  });

  test("認証情報が JSON でなければ、その中身を出さずに失敗する", () => {
    fake("aws", "test-key");
    expect(messageOf(() => callSigned(base, "health"))).toBe(
      "Error: AWS の一時的な認証情報の形が想定と違う",
    );
  });

  test("aws が失敗したら、その出力を出さずに失敗する", () => {
    fake("aws", "arn:aws:sts::example", 255);
    expect(messageOf(() => callSigned(base, "health"))).toBe(
      "Error: AWS の認証情報を取れなかった（aws の終了コード 255）",
    );
  });

  test("署名なしの呼び出しで接続できなければ、URL を出さずに失敗する", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error(`getaddrinfo ${base.hostname}`)));
    await expect(callUnsigned(base, "health")).rejects.toThrow(/^API に接続できなかった$/);
  });
});
