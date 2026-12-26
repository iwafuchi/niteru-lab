import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { z } from "zod";

// e2e テストから、デプロイ済みの Dev の API を呼ぶ。
// CI のログは公開なので、エラーには API の URL も認証情報も、コマンドの出力も入れない（docs/decisions/0005）

const REGION = "ap-northeast-1";
/** 初回の呼び出しは、Lambda の起動と辞書の読み込みを待つ */
const TIMEOUT_SECONDS = 20;

export interface ApiResponse {
  status: number;
  body: unknown;
}

const outputsSchema = z.object({ "NiteruLab-Dev": z.object({ FunctionUrl: z.string() }) });
const credentialsSchema = z.object({
  AccessKeyId: z.string().min(1),
  SecretAccessKey: z.string().min(1),
  SessionToken: z.string().min(1),
});

/** cdk deploy --outputs-file の内容から、Dev の API の URL を返す。署名を別の宛先に送らないよう、形を確かめる */
export function devApiUrl(outputs: unknown): URL {
  const parsed = outputsSchema.safeParse(outputs);
  if (!parsed.success) throw new Error("デプロイの出力に NiteruLab-Dev の FunctionUrl がない");
  const value = parsed.data["NiteruLab-Dev"].FunctionUrl;
  if (!/^https:\/\/[a-z0-9]+\.lambda-url\.ap-northeast-1\.on\.aws\/$/.test(value)) {
    throw new Error("NiteruLab-Dev の FunctionUrl が、東京リージョンの Function URL の形ではない");
  }
  return new URL(value);
}

/** 環境変数 CDK_OUTPUTS_FILE が指す、cdk deploy --outputs-file のファイルから API の URL を読む */
export function readDevApiUrl(): URL {
  const file = process.env["CDK_OUTPUTS_FILE"];
  if (file === undefined || file === "") {
    throw new Error("CDK_OUTPUTS_FILE に、cdk deploy --outputs-file で書いたファイルを指定する");
  }
  return devApiUrl(parseJson(readFileSync(file, "utf8")));
}

/** 署名を付けずに呼ぶ */
export async function callUnsigned(base: URL, path: string): Promise<ApiResponse> {
  const signal = AbortSignal.timeout(TIMEOUT_SECONDS * 1000);
  // fetch の例外は接続先のホスト名を含むので、そのまま投げない
  const response = await fetch(new URL(path, base), { signal }).catch(() => undefined);
  if (response === undefined) throw new Error("API に接続できなかった");
  return { status: response.status, body: parseJson(await response.text()) };
}

/** 実行している環境の AWS の認証情報で SigV4 の署名を付けて呼ぶ。json を渡すと POST にする */
export function callSigned(base: URL, path: string, json?: unknown): ApiResponse {
  const { AccessKeyId, SecretAccessKey, SessionToken } = readCredentials();
  const config = [
    "silent",
    `max-time = ${TIMEOUT_SECONDS}`,
    `aws-sigv4 = "aws:amz:${REGION}:lambda"`,
    `user = ${JSON.stringify(`${AccessKeyId}:${SecretAccessKey}`)}`,
    `header = ${JSON.stringify(`x-amz-security-token: ${SessionToken}`)}`,
    `url = ${JSON.stringify(new URL(path, base).href)}`,
    String.raw`write-out = "\n%{http_code}"`,
  ];
  const data = json === undefined ? [] : ["--json", JSON.stringify(json)];
  // 認証情報は、ほかのプロセスから見える引数ではなく標準入力で渡す
  const result = spawnSync("curl", ["--config", "-", ...data], {
    encoding: "utf8",
    input: config.join("\n"),
  });
  if (result.status !== 0) {
    throw new Error(`API に接続できなかった（curl の終了コード ${String(result.status)}）`);
  }
  const end = result.stdout.lastIndexOf("\n");
  return {
    status: Number(result.stdout.slice(end + 1)),
    body: parseJson(result.stdout.slice(0, end)),
  };
}

function readCredentials(): z.infer<typeof credentialsSchema> {
  const args = ["configure", "export-credentials", "--format", "process"];
  const result = spawnSync("aws", args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`AWS の認証情報を取れなかった（aws の終了コード ${String(result.status)}）`);
  }
  const parsed = credentialsSchema.safeParse(parseJson(result.stdout));
  if (!parsed.success) throw new Error("AWS の一時的な認証情報の形が想定と違う");
  return parsed.data;
}

/** JSON でなければ文字列のまま返す。JSON.parse の例外は中身の一部を含むので、外に出さない */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
