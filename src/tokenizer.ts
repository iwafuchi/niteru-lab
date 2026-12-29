import { createRequire } from "node:module";
import path from "node:path";
import kuromoji from "kuromoji";
import { readCounted, readDigits, readNumber } from "./numerals";

export type Token = {
  /** 表層形（入力文に現れた文字列） */
  surface: string;
  /** 読み（カタカナ）。辞書にない語は表層形をそのまま使う */
  reading: string;
  /** 品詞 */
  pos: string;
};

type Tokenizer = kuromoji.Tokenizer<kuromoji.IpadicFeatures>;

const require = createRequire(import.meta.url);

// kuromoji パッケージに同梱されている辞書（約 18MB）の場所
function defaultDicPath(): string {
  return path.join(path.dirname(require.resolve("kuromoji/package.json")), "dict");
}

// 辞書の読み込みは重いので、プロセス内で一度だけ行い使い回す
let tokenizerPromise: Promise<Tokenizer> | undefined;

export function loadTokenizer(
  dicPath = process.env.KUROMOJI_DIC_PATH ?? defaultDicPath(),
): Promise<Tokenizer> {
  tokenizerPromise ??= new Promise<Tokenizer>((resolve, reject) => {
    kuromoji.builder({ dicPath }).build((err, tokenizer) => {
      if (err) reject(err);
      else resolve(tokenizer);
    });
  }).catch((error: unknown) => {
    // 失敗した Promise をキャッシュし続けないよう、次の呼び出しで再試行させる
    tokenizerPromise = undefined;
    throw error;
  });
  return tokenizerPromise;
}

export async function tokenize(text: string): Promise<Token[]> {
  const tokenizer = await loadTokenizer();
  const features = tokenizer.tokenize(text);
  const tokens: Token[] = [];
  for (let i = 0; i < features.length;) {
    const counted = readNumberAt(features, i);
    if (counted !== undefined) {
      tokens.push(...counted.tokens);
      i = counted.end;
      continue;
    }
    const current = features[i];
    if (current === undefined) break;
    tokens.push({
      surface: current.surface_form,
      reading: current.reading ?? current.surface_form,
      pos: current.pos,
    });
    i += 1;
  }
  return tokens;
}

/**
 * index から始まる数を、続く助数詞と合わせて読む。数でなければ undefined。
 * 辞書は漢数字を 1 文字ずつ、助数詞とも別の語として読むため、音の変化（三百、一本）や
 * 特別な読み（一人、二日）が反映されない。算用数字には読みがない
 */
function readNumberAt(
  features: kuromoji.IpadicFeatures[],
  index: number,
): { tokens: Token[]; end: number } | undefined {
  const at = (i: number) => features[i]?.surface_form ?? "";
  const next = at(index + 1);
  // 辞書は「十分前」の「十分」を、量が足りる意味の 1 語とみなす
  if (at(index) === "十分" && /^[前後]$/.test(next)) {
    return { tokens: [number("十分", "ジュップン")], end: index + 1 };
  }

  const end = numberEnd(features, index);
  if (end === index) return undefined;
  const surface = features
    .slice(index, end)
    .map((f) => f.surface_form)
    .join("");

  // 「1.2人」の「2」。「1.一人で」のような箇条書きの番号と区別するため、算用数字だけで見る。
  // 「1.5万」の「万」のように続く位は、辞書の読みのままにする
  const first = at(index);
  const isDigits = /^\d+$/.test(first);
  if (isDigits && at(index - 1) === "." && features[index - 2]?.pos_detail_1 === "数") {
    return { tokens: [number(first, readDigits(first))], end: index + 1 };
  }

  const counter = features[end];
  if (counter?.reading !== undefined) {
    // 「十分だ」は、時間の 10 分よりも、量が足りる意味で使うことが多い
    if (surface === "十" && counter.surface_form === "分" && !/^[前後]$/.test(at(end + 1))) {
      return { tokens: [number("十分", "ジュウブン")], end: end + 1 };
    }
    const reading = readCounted(
      surface,
      { surface: counter.surface_form, reading: counter.reading },
      at(index - 1).endsWith("月"),
    );
    if (reading?.counter === "") {
      return { tokens: [number(surface + counter.surface_form, reading.number)], end: end + 1 };
    }
    if (reading !== undefined) {
      return {
        tokens: [
          number(surface, reading.number),
          { surface: counter.surface_form, reading: reading.counter, pos: counter.pos },
        ],
        end: end + 1,
      };
    }
  }
  const reading = readNumber(surface);
  if (reading !== undefined) return { tokens: [number(surface, reading)], end };
  // 続く語を合わせると 1 つの数にならない。辞書の読みがない算用数字だけは、ここで読む
  return isDigits
    ? { tokens: [number(first, readNumber(first) ?? first)], end: index + 1 }
    : undefined;
}

function number(surface: string, reading: string): Token {
  return { surface, reading, pos: "名詞" };
}

/** index から続く数の終わり。「1,000」のような桁区切りも数に含める */
function numberEnd(features: kuromoji.IpadicFeatures[], index: number): number {
  const isNumber = (i: number) => features[i]?.pos_detail_1 === "数";
  let end = index;
  while (
    isNumber(end) ||
    (end > index &&
      features[end]?.surface_form === "," &&
      isNumber(end + 1) &&
      /^\d{3}$/.test(features[end + 1]?.surface_form ?? ""))
  ) {
    end += 1;
  }
  return end;
}
