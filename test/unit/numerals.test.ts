import { describe, expect, test } from "vitest";
import { readCounted, readNumber } from "../../src/numerals";

describe("数の読み", () => {
  test.each([
    ["0", "ゼロ"],
    ["4", "ヨン"],
    ["10", "ジュウ"],
    ["21", "ニジュウイチ"],
    ["100", "ヒャク"],
    ["1000", "セン"],
    ["2026", "ニセンニジュウロク"],
    ["10000", "イチマン"],
    ["100000000", "イチオク"],
  ])("算用数字を読む: %s", (text, reading) => {
    expect(readNumber(text)).toBe(reading);
  });

  test.each([
    ["300", "サンビャク"],
    ["600", "ロッピャク"],
    ["800", "ハッピャク"],
    ["3000", "サンゼン"],
    ["8000", "ハッセン"],
    ["10000000", "イッセンマン"],
    ["1000000000000", "イッチョウ"],
    ["10000000000000", "ジュッチョウ"],
  ])("位の前で音が変わる: %s", (text, reading) => {
    expect(readNumber(text)).toBe(reading);
  });

  test.each([
    ["三百六十五", "サンビャクロクジュウゴ"],
    ["千", "セン"],
    ["二〇二六", "ニセンニジュウロク"],
    ["100万", "ヒャクマン"],
    ["3千", "サンゼン"],
    ["1億2000万", "イチオクニセンマン"],
    ["１００", "ヒャク"],
    ["1,234,567", "ヒャクニジュウサンマンヨンセンゴヒャクロクジュウナナ"],
  ])("漢数字・全角・桁区切りも同じ数として読む: %s", (text, reading) => {
    expect(readNumber(text)).toBe(reading);
  });

  test.each([
    ["007", "ゼロゼロナナ"],
    // 兆の位（16 桁）を超える
    ["12345678901234567", "イチニサンヨンゴロクナナハチキュウゼロイチニサンヨンゴロクナナ"],
  ])("0 で始まる数と、大きすぎる数は 1 文字ずつ読む: %s", (text, reading) => {
    expect(readNumber(text)).toBe(reading);
  });

  test("16 桁までは位を付けて読む", () => {
    expect(readNumber("1000000000000000")).toBe("イッセンチョウ");
  });

  test.each(["一二三", "十百", "万", "数百", "1,23", ""])(
    "1 つの数と決められない並びは読まない: %j",
    (text) => {
      expect(readNumber(text)).toBeUndefined();
    },
  );
});

describe("助数詞が付いた数の読み", () => {
  test.each([
    ["1", "一回", "回", "カイ", "イッカイ"],
    ["6", "六回", "回", "カイ", "ロッカイ"],
    ["10", "十回", "回", "カイ", "ジュッカイ"],
    ["100", "百回", "回", "カイ", "ヒャッカイ"],
    ["300", "三百回", "回", "カイ", "サンビャッカイ"],
    ["3", "三回", "回", "カイ", "サンカイ"],
    ["8", "八歳", "歳", "サイ", "ハッサイ"],
    ["6", "六歳", "歳", "サイ", "ロクサイ"],
    ["100", "百歳", "歳", "サイ", "ヒャクサイ"],
  ])("カ行・サ行・タ行の前で音が詰まる: %s（%s）", (number, _label, counter, kana, reading) => {
    expect(read(number, counter, kana)).toBe(reading);
  });

  test.each([
    ["1", "本", "ホン", "イッポン"],
    ["3", "本", "ホン", "サンボン"],
    ["4", "本", "ホン", "ヨンホン"],
    ["1000", "本", "ホン", "センボン"],
    ["3", "匹", "ヒキ", "サンビキ"],
    ["何", "本", "ホン", "ナンボン"],
    ["1", "分", "フン", "イップン"],
    ["3", "分", "フン", "サンプン"],
    ["4", "分", "フン", "ヨンプン"],
    ["5", "分", "フン", "ゴフン"],
    ["1", "歩", "ホ", "イッポ"],
  ])("ハ行の助数詞は、前の音で濁る: %s%s", (number, counter, kana, reading) => {
    expect(read(number, counter, kana)).toBe(reading);
  });

  test.each([
    ["4", "年", "ネン", "ヨネン"],
    ["14", "年", "ネン", "ジュウヨネン"],
    ["40", "年", "ネン", "ヨンジュウネン"],
    ["100", "年", "ネン", "ヒャクネン"],
    ["4", "人", "ニン", "ヨニン"],
    ["4", "時", "ジ", "ヨジ"],
    ["7", "時", "ジ", "シチジ"],
    ["9", "時", "ジ", "クジ"],
    ["0", "時", "ジ", "レイジ"],
    ["24", "時間", "ジカン", "ニジュウヨジカン"],
    ["4", "月", "ツキ", "シガツ"],
    ["12", "月", "ツキ", "ジュウニガツ"],
  ])("年・人・時・月の前で、数の読みが変わる: %s%s", (number, counter, kana, reading) => {
    expect(read(number, counter, kana)).toBe(reading);
  });

  test("13 以上の数と「月」は、月の名前とみなさない", () => {
    expect(read("13", "月", "ツキ")).toBe("ジュウサンツキ");
  });

  test.each([
    ["1", "人", "ニン", "ヒトリ"],
    ["2", "人組", "ニングミ", "フタリグミ"],
    ["3", "日", "ニチ", "ミッカ"],
    ["2", "日間", "ニチカン", "フツカカン"],
    ["20", "日", "ニチ", "ハツカ"],
    ["24", "日", "ニチ", "ニジュウヨッカ"],
    ["1", "つ", "ツ", "ヒトツ"],
    ["20", "歳", "サイ", "ハタチ"],
  ])("数と分けられない読みは、1 つの語にする: %s%s", (number, counter, kana, reading) => {
    const result = readCounted(number, { surface: counter, reading: kana }, false);
    expect(result).toEqual({ number: reading, counter: "" });
  });

  test.each([
    ["11", "人", "ニン", "ジュウイチニン"],
    ["1", "人前", "ニンマエ", "イチニンマエ"],
    ["11", "日", "ニチ", "ジュウイチニチ"],
    ["10", "つ", "ツ", "ジュウツ"],
    ["21", "歳", "サイ", "ニジュウイッサイ"],
  ])("その前後の数や語は、普通に読む: %s%s", (number, counter, kana, reading) => {
    expect(read(number, counter, kana)).toBe(reading);
  });

  test("「1日」は、月の後だけツイタチと読む", () => {
    expect(read("1", "日", "ニチ", false)).toBe("イチニチ");
    expect(read("1", "日", "ニチ", true)).toBe("ツイタチ");
  });

  test("数と決められない並びには、答えを返さない", () => {
    expect(readCounted("一二三", { surface: "回", reading: "カイ" }, false)).toBeUndefined();
  });
});

/** 数と助数詞の読みをつなげて返す */
function read(number: string, counter: string, counterReading: string, afterMonth = false) {
  const result = readCounted(number, { surface: counter, reading: counterReading }, afterMonth);
  return result && `${result.number}${result.counter}`;
}
