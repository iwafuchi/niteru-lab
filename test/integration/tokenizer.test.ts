import { beforeAll, describe, expect, test, vi } from "vitest";
import { loadTokenizer, tokenize } from "../../src/tokenizer";

describe("形態素解析（kuromoji の辞書を使用）", () => {
  beforeAll(async () => {
    await loadTokenizer();
  });

  test("入力文を形態素に分け、それぞれの読みをカタカナで返す", async () => {
    expect(await tokenize("夜に駆ける")).toEqual([
      { surface: "夜", reading: "ヨル", pos: "名詞" },
      { surface: "に", reading: "ニ", pos: "助詞" },
      { surface: "駆ける", reading: "カケル", pos: "動詞" },
    ]);
  });

  test.each(["夜に駆ける", "あ い", "Honoで遊ぶ！", "１２３ＡＢＣ", "お二人と１人"])(
    "表層形をつなげると入力文に戻る（文字を落とさない）: %s",
    async (text) => {
      const tokens = await tokenize(text);
      expect(tokens.map((t) => t.surface).join("")).toBe(text);
    },
  );

  test("辞書にない語は表層形をそのまま読みとして使う", async () => {
    const tokens = await tokenize("Honoで遊ぶ");
    expect(tokens[0]).toEqual({ surface: "Hono", reading: "Hono", pos: "名詞" });
  });
});

describe("一人・二人の読み", () => {
  test("「一人」は 1 つの語として、ヒトリと読む", async () => {
    expect(await tokenize("一人で歩く")).toEqual([
      { surface: "一人", reading: "ヒトリ", pos: "名詞" },
      { surface: "で", reading: "デ", pos: "助詞" },
      { surface: "歩く", reading: "アルク", pos: "動詞" },
    ]);
  });

  test.each([
    ["二人の思い出", "フタリノオモイデ"],
    ["1人で歩く", "ヒトリデアルク"],
    ["２人だけ", "フタリダケ"],
    ["一人一人", "ヒトリヒトリ"],
    ["二人目", "フタリメ"],
    ["二人組", "フタリグミ"],
    ["2026年に一人", "2026ネンニヒトリ"],
    ["1.一人で歩く", "1.ヒトリデアルク"],
  ])("ヒトリ・フタリと読む: %s", async (text, reading) => {
    expect(await readingOf(text)).toBe(reading);
  });

  test.each([
    ["十一人", "ジュウイチニン"],
    ["二十二人", "ニジュウニニン"],
    ["12人", "12ニン"],
    ["1.2人", "1.2ニン"],
    ["三人", "サンニン"],
    ["三人組", "サンニングミ"],
    ["一人前", "イチニンマエ"],
    ["一人称", "イチニンショウ"],
    ["二人三脚", "ニニンサンキャク"],
    ["第一人者", "ダイイチニンシャ"],
    ["二人間", "ニニンゲン"],
  ])("大きな数の一部や、音読みの語は変えない: %s", async (text, reading) => {
    expect(await readingOf(text)).toBe(reading);
  });
});

describe("辞書の読み込み", () => {
  test("辞書の読み込みはプロセス内で一度だけ行い、同じ Tokenizer を使い回す", async () => {
    const fresh = await importFresh();
    expect(fresh.loadTokenizer()).toBe(fresh.loadTokenizer());
  });

  test("読み込みに失敗しても、次の呼び出しで再試行できる", async () => {
    const fresh = await importFresh();
    await expect(fresh.loadTokenizer("/nonexistent/dict")).rejects.toThrow(
      "no such file or directory",
    );
    await expect(fresh.loadTokenizer()).resolves.toBeDefined();
  });
});

async function readingOf(text: string) {
  const tokens = await tokenize(text);
  return tokens.map((t) => t.reading).join("");
}

// モジュール内のキャッシュを他のテストと共有しないよう、読み込み直す
async function importFresh() {
  vi.resetModules();
  return import("../../src/tokenizer");
}
