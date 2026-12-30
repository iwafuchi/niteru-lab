import { describe, expect, test } from "vitest";
import { app } from "../../src/app";

// HTTP 層の振る舞い（ステータスコードとレスポンスの形）を確認する。
// 入力検証の細かい境界値は unit/validation.test.ts で確認する
describe("GET /health", () => {
  test("200 と { status: 'ok' } を返す", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});

describe("POST /tokenize", () => {
  test("200 と、入力文・読み全体・形態素の一覧を返す", async () => {
    const res = await post("/tokenize", JSON.stringify({ text: "夜に駆ける" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      text: "夜に駆ける",
      reading: "ヨルニカケル",
      tokens: [
        { surface: "夜", reading: "ヨル", pos: "名詞" },
        { surface: "に", reading: "ニ", pos: "助詞" },
        { surface: "駆ける", reading: "カケル", pos: "動詞" },
      ],
    });
  });
});

describe("POST /search", () => {
  test("200 と、似ているフレーズを曲名と作詞者つきで返す", async () => {
    const res = await post("/search", JSON.stringify({ text: "ゆうやけこやけのあかとんぼ" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      matches: [
        { text: "夕焼小焼の赤とんぼ", title: "赤とんぼ", lyricist: "三木露風", similarity: 1 },
        {},
        {},
        {},
        {},
      ],
    });
  });

  test("似ているフレーズがなければ、200 と空の一覧を返す", async () => {
    const res = await post("/search", JSON.stringify({ text: "xyz" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ matches: [] });
  });
});

describe.each(["/tokenize", "/search"])("POST %s のリクエストの不備", (path) => {
  test("JSON として解釈できないボディには 400 とエラーメッセージを返す", async () => {
    const res = await post(path, "oops");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "ボディを JSON として解釈できません" });
  });

  test.each(["text/plain", "application/x-www-form-urlencoded"])(
    "content-type が JSON でなければ 400 とエラーメッセージを返す: %s",
    async (contentType) => {
      const res = await post(path, JSON.stringify({ text: "あい" }), contentType);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "content-type に application/json を指定してください",
      });
    },
  );

  test("content-type に文字コードが付いていても受け付ける", async () => {
    const body = JSON.stringify({ text: "あい" });
    expect((await post(path, body, "application/json; charset=utf-8")).status).toBe(200);
  });

  test("入力検証に失敗したら 400 とエラーメッセージを返す", async () => {
    const res = await post(path, JSON.stringify({ text: "あ".repeat(1001) }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "text は 1000 文字以内で指定してください" });
  });

  test("空白や記号だけの入力はリクエストの不備として 400 を返す", async () => {
    const res = await post(path, JSON.stringify({ text: "　！？ " }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "text には文字か数字を 1 文字以上含めてください",
    });
  });
});

describe("未定義のルート", () => {
  test("404 を返す", async () => {
    const res = await app.request("/unknown");
    expect(res.status).toBe(404);
  });
});

function post(path: string, body: string, contentType = "application/json") {
  return app.request(path, { method: "POST", headers: { "content-type": contentType }, body });
}
