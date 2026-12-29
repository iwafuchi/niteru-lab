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

  test.each([
    "夜に駆ける",
    "あ い",
    "Honoで遊ぶ！",
    "１２３ＡＢＣ",
    "お二人と１人",
    "1,000回と3.14と三百六十五日",
  ])("表層形をつなげると入力文に戻る（文字を落とさない）: %s", async (text) => {
    const tokens = await tokenize(text);
    expect(tokens.map((t) => t.surface).join("")).toBe(text);
  });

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
    ["2026年に一人", "ニセンニジュウロクネンニヒトリ"],
    ["1.一人で歩く", "イチ.ヒトリデアルク"],
  ])("ヒトリ・フタリと読む: %s", async (text, reading) => {
    expect(await readingOf(text)).toBe(reading);
  });

  test.each([
    ["十一人", "ジュウイチニン"],
    ["二十二人", "ニジュウニニン"],
    ["12人", "ジュウニニン"],
    ["1.2人", "イチ.ニニン"],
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

describe("数の読み（細かい組み合わせは unit/numerals.test.ts）", () => {
  test("数は 1 つの語にまとめ、助数詞とは分けて返す", async () => {
    expect(await tokenize("三百年")).toEqual([
      { surface: "三百", reading: "サンビャク", pos: "名詞" },
      { surface: "年", reading: "ネン", pos: "名詞" },
    ]);
  });

  test("数と分けられない読みは、助数詞も合わせて 1 つの語にする", async () => {
    expect(await tokenize("3日")).toEqual([{ surface: "3日", reading: "ミッカ", pos: "名詞" }]);
  });

  test.each([
    ["100年先も", "ヒャクネンサキモ"],
    ["１００年", "ヒャクネン"],
    ["1,000回", "センカイ"],
    ["1,000万円", "イッセンマンエン"],
    ["4時半", "ヨジハン"],
    ["4月1日", "シガツツイタチ"],
    ["四月一日", "シガツツイタチ"],
    ["2つの星", "フタツノホシ"],
    ["何本も", "ナンボンモ"],
    ["二日目の朝", "フツカメノアサ"],
    ["3回目の春", "サンカイメノハル"],
    ["10分前", "ジュップンマエ"],
    ["十分前", "ジュップンマエ"],
    ["十分間", "ジュップンカン"],
  ])("算用数字も漢数字も、助数詞に合わせて読む: %s", async (text, reading) => {
    expect(await readingOf(text)).toBe(reading);
  });

  test.each([
    ["もう十分だ", "モウジュウブンダ"],
    // 文の終わりでは、辞書は「十」と「分」に分ける
    ["十分", "ジュウブン"],
  ])("「十分」だけなら、量が足りる意味のジュウブンと読む: %s", async (text, reading) => {
    expect(await readingOf(text)).toBe(reading);
  });

  test.each([
    ["3.14", "サン.イチヨン"],
    ["1.5万人", "イチ.ゴマンニン"],
  ])("小数点の後の算用数字は 1 文字ずつ読む: %s", async (text, reading) => {
    expect(await readingOf(text)).toBe(reading);
  });

  test.each([
    ["12000万円", "イチマンニセンマンエン"],
    ["2026,100", "ニセンニジュウロク,ヒャク"],
  ])("全体を 1 つの数と読めない並びでも、算用数字を残さない: %s", async (text, reading) => {
    expect(await readingOf(text)).toBe(reading);
  });

  test.each([
    ["一、二、三", "イチ、ニ、サン"],
    ["一二三", "イチニサン"],
    ["数百年", "スウヒャクネン"],
    ["三分の一", "サンブンノイチ"],
    ["三日月", "ミカヅキ"],
    ["七夕", "タナバタ"],
    ["千の夜", "センノヨル"],
    ["一番", "イチバン"],
  ])("数と決められない並びや、辞書にある語は変えない: %s", async (text, reading) => {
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
