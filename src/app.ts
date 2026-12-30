import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono/validator";
import { searchPhrases } from "./search";
import { tokenize } from "./tokenizer";
import { parseTextRequest } from "./validation";

const JSON_CONTENT_TYPE = /^application\/json\s*(;|$)/i;

export const app = new Hono();

/** ボディの text を検証する。不備があれば 400 と { error } を返す */
const textBody = validator("json", (body: unknown, c) => {
  // JSON でない content-type のとき、validator はボディを読まずに空のオブジェクトを渡してくる
  if (!JSON_CONTENT_TYPE.test(c.req.header("content-type") ?? "")) {
    return c.json({ error: "content-type に application/json を指定してください" }, 400);
  }
  const input = parseTextRequest(body);
  return input.ok ? { text: input.text } : c.json({ error: input.error }, 400);
});

app.get("/health", (c) => c.json({ status: "ok" }));

app.post("/tokenize", textBody, async (c) => {
  const { text } = c.req.valid("json");
  const tokens = await tokenize(text);
  return c.json({ text, reading: tokens.map((t) => t.reading).join(""), tokens });
});

app.post("/search", textBody, async (c) => {
  const { text } = c.req.valid("json");
  return c.json({ matches: await searchPhrases(text) });
});

app.onError((error, c) => {
  // validator は、ボディを JSON として解釈できないときに例外を投げる
  if (error instanceof HTTPException && error.status === 400) {
    return c.json({ error: "ボディを JSON として解釈できません" }, 400);
  }
  console.error(error);
  return c.json({ error: "サーバーでエラーが発生しました" }, 500);
});
