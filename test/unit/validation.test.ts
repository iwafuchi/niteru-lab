import { describe, expect, test } from "vitest";
import { MAX_TEXT_LENGTH, parseTextRequest } from "../../src/validation";

describe("text を受け取る API の入力検証", () => {
  describe("受け付ける入力", () => {
    test("text に文字列を指定すると、その文字列をそのまま受け付ける", () => {
      expect(parseTextRequest({ text: "夜に駆ける" })).toEqual({
        ok: true,
        text: "夜に駆ける",
      });
    });

    test("空白を含む文字列も加工せずに受け付ける（正規化は類似度判定側の責務）", () => {
      expect(parseTextRequest({ text: "あ い" })).toEqual({ ok: true, text: "あ い" });
    });

    test(`${MAX_TEXT_LENGTH} 文字ちょうどは受け付ける`, () => {
      const text = "あ".repeat(MAX_TEXT_LENGTH);
      expect(parseTextRequest({ text })).toEqual({ ok: true, text });
    });

    test.each([
      ["絵文字（サロゲートペア）", "🎵"],
      ["結合された絵文字（家族）", "👨‍👩‍👧"],
      ["濁点を結合文字で表した仮名", "が"],
    ])("文字数は見た目の 1 文字単位で数え、%sも 1 文字として扱う", (_label, char) => {
      // 記号だけの入力は別の仕様で拒否されるため、先頭に文字を 1 つ置く
      const text = "あ" + char.repeat(MAX_TEXT_LENGTH - 1);
      expect(text.length).toBeGreaterThan(MAX_TEXT_LENGTH);
      expect(parseTextRequest({ text })).toEqual({ ok: true, text });
      expect(parseTextRequest({ text: text + char }).ok).toBe(false);
    });

    test("text 以外のプロパティは無視する", () => {
      expect(parseTextRequest({ text: "あい", extra: 1 })).toEqual({ ok: true, text: "あい" });
    });
  });

  describe("拒否する入力", () => {
    test(`${MAX_TEXT_LENGTH + 1} 文字以上は拒否する`, () => {
      const result = parseTextRequest({ text: "あ".repeat(MAX_TEXT_LENGTH + 1) });
      expect(result).toEqual({
        ok: false,
        error: `text は ${MAX_TEXT_LENGTH} 文字以内で指定してください`,
      });
    });

    test("空文字は拒否する", () => {
      expect(parseTextRequest({ text: "" }).ok).toBe(false);
    });

    test.each([" ", "　\n\t", "！？", "🎵♪"])(
      "空白や記号だけで、正規化すると空になる入力は拒否する: %j",
      (text) => {
        expect(parseTextRequest({ text })).toEqual({
          ok: false,
          error: "text には文字か数字を 1 文字以上含めてください",
        });
      },
    );

    test("記号に囲まれていても、文字が 1 文字あれば受け付ける", () => {
      expect(parseTextRequest({ text: "「あ」" })).toEqual({ ok: true, text: "「あ」" });
    });

    test.each([
      ["数値", 123],
      ["null", null],
      ["配列", ["あい"]],
      ["オブジェクト", { value: "あい" }],
    ])("text が%sなら拒否する", (_label, text) => {
      expect(parseTextRequest({ text })).toEqual({
        ok: false,
        error: "text は空でない文字列で指定してください",
      });
    });

    test.each([
      ["undefined（JSON として解釈できない）", undefined],
      ["null", null],
      ["文字列", "あい"],
      ["配列", [{ text: "あい" }]],
      ["text のないオブジェクト", {}],
    ])("ボディが%sなら拒否する", (_label, body) => {
      expect(parseTextRequest(body).ok).toBe(false);
    });
  });
});
