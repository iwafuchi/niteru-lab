import { toReading } from "./reading";
import { similarity } from "./similarity";
import songsJson from "./songs.json" with { type: "json" };

/** 1 回の検索で返す件数の上限 */
const MAX_MATCHES = 5;

type Song = {
  title: string;
  lyricist: string;
  phrases: {
    text: string;
    /** 歌うときの読み。辞書の読みと違うときだけ書く */
    reading?: string;
  }[];
};
type Phrase = { text: string; title: string; lyricist: string };
type Candidate<T> = { item: T; readings: string[] };

export type Match = Phrase & {
  /** 読みの類似度（0 より大きく 1 以下） */
  similarity: number;
};

const songs: Song[] = songsJson;

/** 読みの似ている順に、limit 件まで返す。共通する部分がないものは除く */
export function rank<T>(
  reading: string,
  candidates: Candidate<T>[],
  limit: number,
): { item: T; similarity: number }[] {
  return candidates
    .map(({ item, readings }) => ({
      item,
      similarity: Math.max(...readings.map((r) => similarity(reading, r))),
    }))
    .filter((r) => r.similarity > 0)
    .toSorted((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
}

/**
 * フレーズの読みを用意する。辞書は古い歌詞の読みをよく間違えるので、歌うときの読みがデータに
 * あれば両方と比べる。辞書の読みも残すのは、漢字で入力されると同じ間違え方をして一致するため
 */
async function readPhrases(): Promise<Candidate<Phrase>[]> {
  return Promise.all(
    songs.flatMap(({ title, lyricist, phrases }) =>
      phrases.map(async (phrase) => {
        const analyzed = await toReading(phrase.text);
        return {
          item: { text: phrase.text, title, lyricist },
          readings: phrase.reading === undefined ? [analyzed] : [phrase.reading, analyzed],
        };
      }),
    ),
  );
}

// 読みは変わらないので、プロセス内で一度だけ求めて使い回す
let phrasesPromise: Promise<Candidate<Phrase>[]> | undefined;

export function loadPhrases(): Promise<Candidate<Phrase>[]> {
  phrasesPromise ??= readPhrases().catch((error: unknown) => {
    // 失敗した Promise をキャッシュし続けないよう、次の呼び出しで再試行させる
    phrasesPromise = undefined;
    throw error;
  });
  return phrasesPromise;
}

/** 入力文に読みが似ているフレーズを、似ている順に返す */
export async function searchPhrases(text: string): Promise<Match[]> {
  const [reading, phrases] = await Promise.all([toReading(text), loadPhrases()]);
  return rank(reading, phrases, MAX_MATCHES).map(({ item, similarity: score }) => ({
    text: item.text,
    title: item.title,
    lyricist: item.lyricist,
    similarity: score,
  }));
}
