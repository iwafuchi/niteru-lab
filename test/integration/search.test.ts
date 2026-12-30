import { describe, expect, test } from "vitest";
import { searchPhrases } from "../../src/search";

// 著作権の切れた歌詞を使い、入力から元のフレーズを見つけられるかを確かめる
describe("似ているフレーズを探す", () => {
  test.each([
    ["表記が同じ", "夕焼小焼の赤とんぼ", "夕焼小焼の赤とんぼ"],
    ["空白や記号が違う", "夕焼小焼の、 赤とんぼ！", "夕焼小焼の赤とんぼ"],
    ["すべてひらがな", "ゆうやけこやけのあかとんぼ", "夕焼小焼の赤とんぼ"],
    ["読みが同じで漢字が違う", "カラスなぜ泣くの", "烏なぜ啼くの"],
    ["辞書が読み間違える語を漢字で書く", "忘れがたき故郷", "忘れがたき故郷"],
    ["辞書と違う読みで歌う語をひらがなで書く", "わすれがたきふるさと", "忘れがたき故郷"],
  ])("%s入力は、類似度 1 で 1 位になる", async (_label, input, expected) => {
    const [first] = await searchPhrases(input);
    expect(first).toMatchObject({ text: expected, similarity: 1 });
  });

  test.each([
    ["うさぎおいしいかの山", "兎追いしかの山"],
    ["夕焼け小焼けで赤とんぼ", "夕焼小焼の赤とんぼ"],
    ["屋根まで飛んで消えた", "屋根まで飛んでこわれて消えた"],
    ["カラスはなぜ泣くの", "烏なぜ啼くの"],
    ["春のうららかな隅田川", "春のうららの隅田川"],
    ["菜の花畑に", "菜の花畠に入日薄れ"],
    ["黄色い月がかかる", "揺籃のゆめに黄色い月がかかるよ"],
  ])("うろ覚えや一部だけの入力でも、元のフレーズが 1 位になる: %s", async (input, expected) => {
    const [first] = await searchPhrases(input);
    expect(first?.text).toBe(expected);
    expect(first?.similarity).toBeLessThan(1);
  });

  test("曲名と作詞者を付け、最大 5 件を似ている順に返す", async () => {
    const matches = await searchPhrases("夕焼小焼の赤とんぼ");
    expect(matches[0]).toEqual({
      text: "夕焼小焼の赤とんぼ",
      title: "赤とんぼ",
      lyricist: "三木露風",
      similarity: 1,
    });
    expect(matches).toHaveLength(5);
    const scores = matches.map((m) => m.similarity);
    expect(scores).toEqual(scores.toSorted((a, b) => b - a));
  });
});
