import { createRequire } from "node:module";
import path from "node:path";
import kuromoji from "kuromoji";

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
  for (let i = 0; i < features.length; i++) {
    const current = features[i];
    if (current === undefined) break;
    const people = continuesNumber(features, i) ? undefined : peopleCount(current, features[i + 1]);
    if (people !== undefined) {
      tokens.push(people);
      i += 1;
      continue;
    }
    tokens.push({
      surface: current.surface_form,
      reading: current.reading ?? current.surface_form,
      pos: current.pos,
    });
  }
  return tokens;
}

const PEOPLE_STEMS = new Map([
  ...["一", "1", "１"].map((n) => [n, "ヒト"] as const),
  ...["二", "2", "２"].map((n) => [n, "フタ"] as const),
]);
const PEOPLE_COUNTERS = new Map([
  ["人", "リ"],
  ["人組", "リグミ"],
]);

/**
 * 「十一人」の「一」や「1.2人」の「2」のように、前の数から続く数の一部か。
 * 小数点と桁区切りは算用数字の前だけで見る。「1.一人で」のような箇条書きの番号と区別するため
 */
function continuesNumber(features: kuromoji.IpadicFeatures[], index: number): boolean {
  const isNumber = (i: number) => features[i]?.pos_detail_1 === "数";
  if (isNumber(index - 1)) return true;
  return (
    /^\d/.test(features[index]?.surface_form ?? "") &&
    /^[.,]$/.test(features[index - 1]?.surface_form ?? "") &&
    isNumber(index - 2)
  );
}

/**
 * 「一人」「二人」を、ヒトリ・フタリと読む 1 つの語にする。当てはまらなければ undefined。
 * 辞書は数と「人」に分けてイチニン・ニニンと読むが、合わせて 1 つの読みなので分けられない
 */
function peopleCount(
  current: kuromoji.IpadicFeatures,
  next: kuromoji.IpadicFeatures | undefined,
): Token | undefined {
  if (next === undefined) return undefined;
  const stem = PEOPLE_STEMS.get(current.surface_form);
  const counter = PEOPLE_COUNTERS.get(next.surface_form);
  if (stem === undefined || counter === undefined) return undefined;
  return {
    surface: current.surface_form + next.surface_form,
    reading: stem + counter,
    pos: current.pos,
  };
}
