import { describe, expect, test } from "vitest";
import songs from "../../src/songs.json" with { type: "json" };

// 公開リポジトリに置けるのは、著作権の切れた歌詞だけ（docs/decisions/0018）
describe("歌詞のデータ", () => {
  test.each(songs)("$title の作詞者は、1967 年までに亡くなっている", ({ lyricistDied }) => {
    expect(lyricistDied).toBeLessThanOrEqual(1967);
  });

  test("同じフレーズを 2 回載せない（検索の結果に同じものが並ぶため）", () => {
    const texts = songs.flatMap((s) => s.phrases.map((p) => p.text));
    expect(texts.filter((t, i) => texts.indexOf(t) !== i)).toEqual([]);
  });

  test("読みはカタカナだけで書く（ほかの文字が混ざると、入力の読みと一致しないため）", () => {
    const readings = songs.flatMap((s) =>
      s.phrases.flatMap((p) => (p.reading === undefined ? [] : [p.reading])),
    );
    expect(readings.length).toBeGreaterThan(0);
    expect(readings.filter((r) => !/^[ァ-ヶー]+$/.test(r))).toEqual([]);
  });
});
