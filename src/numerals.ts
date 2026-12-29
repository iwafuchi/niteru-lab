// 数と助数詞の読み。助数詞ごとの規則は Open JTalk（njd_set_digit）の分類を参考に、
// 歌詞や日常の文によく出るものだけを書いた

const DIGITS = ["", "イチ", "ニ", "サン", "ヨン", "ゴ", "ロク", "ナナ", "ハチ", "キュウ"];
const HUNDREDS = new Map([
  [1, "ヒャク"],
  [3, "サンビャク"],
  [6, "ロッピャク"],
  [8, "ハッピャク"],
]);
const THOUSANDS = new Map([
  [1, "セン"],
  [3, "サンゼン"],
  [8, "ハッセン"],
]);
/** 4 桁ごとの位の読み。下の位から並べる */
const BIG_UNITS = ["", "マン", "オク", "チョウ"];
const MAX_DIGITS = BIG_UNITS.length * 4;

const KANJI_DIGITS = "〇一二三四五六七八九";
const SMALL_NUMBER = /^(?:(\d?)千)?(?:(\d?)百)?(?:(\d?)十)?(\d?)$/;
const BIG_NUMBER = /^(?:(.+?)兆)?(?:(.+?)億)?(?:(.+?)万)?(.*)$/;

/** 1 つの数として読む。漢数字の「一二三」のように、1 つの数と決められないものは undefined */
export function readNumber(text: string): string | undefined {
  const normalized = normalizeNumber(text);
  if (/^0\d|^\d{17}/.test(normalized)) return readDigits(normalized);
  const groups = parseGroups(normalized);
  return groups && readGroups(groups);
}

/** 1 文字ずつ読む。小数点の後の数や、0 で始まる番号に使う */
export function readDigits(text: string): string {
  return Array.from(normalizeNumber(text), (d) => (d === "0" ? "ゼロ" : DIGITS[Number(d)])).join(
    "",
  );
}

/** 全角と桁区切りをそろえ、「二〇二六」のような位取りの漢数字は算用数字にする */
function normalizeNumber(text: string): string {
  const ascii = text
    .normalize("NFKC")
    .replace(/^\d{1,3}(?:,\d{3})+(?!\d)/, (matched) => matched.replaceAll(",", ""));
  const positional = /^[〇一二三四五六七八九]{2,}$/.test(ascii) && ascii.includes("〇");
  return positional ? toArabic(ascii) : ascii;
}

function toArabic(text: string): string {
  return text.replaceAll(/[〇一二三四五六七八九]/g, (c) => String(KANJI_DIGITS.indexOf(c)));
}

/** 数を 4 桁ごとに分ける（下の位から）。数として正しくなければ undefined */
function parseGroups(text: string): number[] | undefined {
  if (/^\d+$/.test(text)) {
    const padded = text.padStart(MAX_DIGITS, "0");
    return BIG_UNITS.map((_, i) =>
      Number(padded.slice(MAX_DIGITS - 4 * (i + 1), MAX_DIGITS - 4 * i)),
    );
  }
  if (text === "") return undefined;
  const parts = BIG_NUMBER.exec(text)?.slice(1).toReversed() ?? [];
  const groups = parts.map((part) => (part ? parseSmall(part) : 0));
  return groups.every((group) => group !== undefined) ? groups : undefined;
}

/** 1〜9999 の数を読み取る */
function parseSmall(text: string): number | undefined {
  if (/^[1-9]\d{0,3}$/.test(text)) return Number(text);
  // 位のない漢数字の並び（一二三）は、1 つの数か、数を順に並べたものか決められない
  if (/[一二三四五六七八九]{2}/.test(text)) return undefined;
  const match = SMALL_NUMBER.exec(toArabic(text));
  if (match === null) return undefined;
  const [, thousands, hundreds, tens, ones] = match;
  return (
    digitOf(thousands) * 1000 + digitOf(hundreds) * 100 + digitOf(tens) * 10 + Number(ones ?? 0)
  );
}

/** 位の前の数。「千」のように省略されていれば 1、位そのものがなければ 0 */
function digitOf(captured: string | undefined): number {
  return captured === "" ? 1 : Number(captured ?? 0);
}

function readGroups(groups: number[]): string {
  const reading = groups
    .map((group, i) => {
      if (group === 0) return "";
      const unit = BIG_UNITS[i] ?? "";
      const small = group === 1000 && i > 0 ? "イッセン" : readSmall(group);
      return unit === "チョウ" ? geminate(small, "タ") + unit : small + unit;
    })
    .toReversed()
    .join("");
  return reading === "" ? "ゼロ" : reading;
}

function digit(n: number): string {
  return DIGITS[n] ?? "";
}

function readSmall(value: number): string {
  const at = (unit: number) => Math.floor(value / unit) % 10;
  const thousands = at(1000);
  const hundreds = at(100);
  const tens = at(10);
  return [
    thousands === 0 ? "" : (THOUSANDS.get(thousands) ?? `${digit(thousands)}セン`),
    hundreds === 0 ? "" : (HUNDREDS.get(hundreds) ?? `${digit(hundreds)}ヒャク`),
    tens === 0 ? "" : `${tens === 1 ? "" : digit(tens)}ジュウ`,
    digit(at(1)),
  ].join("");
}

/** 次の音の行。カ行・ハ行の前では、タ行・サ行の前より多くの数で音が詰まる */
type Row = "カ" | "タ" | "ハ";

function geminate(number: string, next: Row): string {
  const pattern =
    next === "タ" ? /(イ)チ$|(ハ)チ$|(ジュ)ウ$/ : /(イ|ハ)チ$|(ロ|[ヒビピ]ャ)ク$|(ジュ)ウ$/;
  return number.replace(pattern, (matched) => `${matched.slice(0, -1)}ッ`);
}

const counters = (text: string) => new Set(text.split(" "));
/** 音が詰まる助数詞。ここにないもの（番、枚、度など）は、読みをつなげるだけ */
const GEMINATING: [Set<string>, Row][] = [
  [counters("回 階 個 曲 件 軒 光年 か月 ヶ月 カ月 ヵ月 ケ月 か所 ヶ所 カ所 箇所"), "カ"],
  [counters("歳 才 冊 足 通 点 着 頭 週間 世紀 センチ 丁目"), "タ"],
  [counters("本 匹 杯 分 分間 泊 歩 発"), "ハ"],
];
/** 「ン」の後で、バ行になるハ行の助数詞。ほかはパ行になる */
const VOICED = counters("本 匹 杯");
const TO_VOICED = new Map(Array.from("ハヒフヘホ", (c, i) => [c, "バビブベボ"[i] ?? c]));
const TO_SEMI_VOICED = new Map(Array.from("ハヒフヘホ", (c, i) => [c, "パピプペポ"[i] ?? c]));

/** 助数詞の前で読みが変わる数。数の読みの終わりを置き換える */
const FOUR = /ヨン$/;
const NUMBER_CHANGES: [Set<string>, [RegExp, string][]][] = [
  [counters("年 年間 年生 年代 年度 円 人 人前 人組"), [[FOUR, "ヨ"]]],
  [
    counters("時 時間 時半"),
    [
      [FOUR, "ヨ"],
      [/ナナ$/, "シチ"],
      [/キュウ$/, "ク"],
      [/^ゼロ$/, "レイ"],
    ],
  ],
  [
    counters("月"),
    [
      [FOUR, "シ"],
      [/ナナ$/, "シチ"],
      [/キュウ$/, "ク"],
    ],
  ],
];

const DAYS = new Map([
  [2, "フツカ"],
  [3, "ミッカ"],
  [4, "ヨッカ"],
  [5, "イツカ"],
  [6, "ムイカ"],
  [7, "ナノカ"],
  [8, "ヨウカ"],
  [9, "ココノカ"],
  [10, "トオカ"],
  [14, "ジュウヨッカ"],
  [20, "ハツカ"],
  [24, "ニジュウヨッカ"],
] as const);
const withSuffix = (suffix: string) => new Map([...DAYS].map(([n, r]) => [n, r + suffix]));
const TWENTY_YEARS_OLD = new Map([[20, "ハタチ"]]);
/** 数と助数詞に分けられない読み */
const FUSED = new Map<string, ReadonlyMap<number, string>>([
  [
    "人",
    new Map([
      [1, "ヒトリ"],
      [2, "フタリ"],
    ]),
  ],
  [
    "人組",
    new Map([
      [1, "ヒトリグミ"],
      [2, "フタリグミ"],
    ]),
  ],
  ["日", DAYS],
  ["日間", withSuffix("カン")],
  ["日目", withSuffix("メ")],
  ["歳", TWENTY_YEARS_OLD],
  ["才", TWENTY_YEARS_OLD],
  [
    "つ",
    new Map(
      ["ヒト", "フタ", "ミッ", "ヨッ", "イツ", "ムッ", "ナナ", "ヤッ", "ココノ"].map(
        (r, i) => [i + 1, `${r}ツ`] as const,
      ),
    ),
  ],
]);

export type CountedReading = {
  /** 数の読み。数と助数詞に分けられないときは、全体の読み */
  number: string;
  /** 助数詞の読み。数と分けられないときは空 */
  counter: string;
};

/**
 * 数に助数詞が続くときの読み。数と決められなければ undefined。
 * afterMonth は、「4月1日」のように月のすぐ後にあるか（1日をツイタチと読む）
 */
export function readCounted(
  text: string,
  counter: { surface: string; reading: string },
  afterMonth: boolean,
): CountedReading | undefined {
  const plain = text === "何" ? "ナン" : readNumber(text);
  if (plain === undefined) return undefined;
  const value = smallValue(text);

  if (value === 1 && counter.surface === "日" && afterMonth) {
    return { number: "ツイタチ", counter: "" };
  }
  const fused = value === undefined ? undefined : FUSED.get(counter.surface)?.get(value);
  if (fused !== undefined) return { number: fused, counter: "" };

  if (counter.surface === "月") {
    if (value === undefined || value < 1 || value > 12) {
      return { number: plain, counter: counter.reading };
    }
    return { number: changeNumber(plain, "月"), counter: "ガツ" };
  }

  const row = GEMINATING.find(([surfaces]) => surfaces.has(counter.surface))?.[1];
  const number = changeNumber(row ? geminate(plain, row) : plain, counter.surface);
  return { number, counter: row === "ハ" ? voice(number, counter) : counter.reading };
}

/** 1 万未満の数の値。それ以外は undefined */
function smallValue(text: string): number | undefined {
  const [value, ...rest] = parseGroups(normalizeNumber(text)) ?? [];
  return rest.every((group) => group === 0) ? value : undefined;
}

function changeNumber(number: string, counter: string): string {
  const changes = NUMBER_CHANGES.find(([surfaces]) => surfaces.has(counter))?.[1] ?? [];
  const change = changes.find(([pattern]) => pattern.test(number));
  return change ? number.replace(change[0], change[1]) : number;
}

/** ハ行の助数詞の最初の音を、前の数の終わりの音に合わせて変える */
function voice(number: string, counter: { surface: string; reading: string }): string {
  const [first = "", ...rest] = counter.reading;
  const voiced = VOICED.has(counter.surface);
  let table: ReadonlyMap<string, string> | undefined;
  if (number.endsWith("ッ")) table = TO_SEMI_VOICED;
  else if (number.endsWith("ン") && !(voiced && FOUR.test(number))) {
    table = voiced ? TO_VOICED : TO_SEMI_VOICED;
  }
  return (table?.get(first) ?? first) + rest.join("");
}
