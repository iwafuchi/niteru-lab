import { describe, expect, test } from "vitest";
import { rank } from "../../src/search";

const candidate = (id: string, ...readings: string[]) => ({ item: id, readings });

describe("似ている順に並べる", () => {
  test("類似度の高い順に返す", () => {
    const ranked = rank(
      "アカトンボ",
      [candidate("遠い", "アカイクツ"), candidate("同じ", "アカトンボ")],
      5,
    );
    expect(ranked.map((r) => r.item)).toEqual(["同じ", "遠い"]);
    expect(ranked[0]?.similarity).toBe(1);
  });

  test("読みが複数ある候補は、いちばん似ている読みで比べる", () => {
    expect(rank("フルサト", [candidate("故郷", "コキョウ", "フルサト")], 5)).toEqual([
      { item: "故郷", similarity: 1 },
    ]);
  });

  test("共通する部分がない候補は返さない", () => {
    expect(rank("アカトンボ", [candidate("無関係", "ユキヤコンコ")], 5)).toEqual([]);
  });

  test("上限の件数ちょうどまで返し、超えた分は切り捨てる", () => {
    const candidates = ["a", "b", "c"].map((id) => candidate(id, "アカトンボ"));
    expect(rank("アカトンボ", candidates, 3)).toHaveLength(3);
    expect(rank("アカトンボ", candidates, 2).map((r) => r.item)).toEqual(["a", "b"]);
  });

  test("類似度が同じなら、もとの並び順を保つ", () => {
    const candidates = ["z", "a", "m"].map((id) => candidate(id, "アカトンボ"));
    expect(rank("アカトンボ", candidates, 5).map((r) => r.item)).toEqual(["z", "a", "m"]);
  });
});
