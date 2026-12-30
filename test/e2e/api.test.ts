import { beforeAll, describe, expect, test } from "vitest";
import { callSigned, callUnsigned, readDevApiUrl } from "./dev-api";

// 本物の環境でしか確かめられないことだけを見る。API の仕様の正は test/integration/app.test.ts
describe("デプロイ済みの Dev の API", () => {
  let url: URL;
  beforeAll(() => {
    url = readDevApiUrl();
  });

  test("署名のないリクエストは 403 で断る（IAM 認証が効いている）", async () => {
    expect((await callUnsigned(url, "health")).status).toBe(403);
  });

  test("署名したリクエストに応答する", () => {
    expect(callSigned(url, "health")).toEqual({ status: 200, body: { status: "ok" } });
  });

  test("Lambda に含めた辞書を読み、読みを返す", () => {
    expect(callSigned(url, "tokenize", { text: "夜に駆ける" })).toMatchObject({
      status: 200,
      body: { reading: "ヨルニカケル" },
    });
  });

  test("Lambda に含めた歌詞から、似ているフレーズを探す", () => {
    expect(callSigned(url, "search", { text: "ゆうやけこやけのあかとんぼ" })).toMatchObject({
      status: 200,
      body: { matches: [{ text: "夕焼小焼の赤とんぼ" }, {}, {}, {}, {}] },
    });
  });
});
