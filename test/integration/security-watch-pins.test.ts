import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { TOOLS, pinnedTools } from "../../scripts/security-watch";

const ROOT = path.join(import.meta.dirname, "../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const workflowsDir = path.join(ROOT, ".github/workflows");

// ファイルの書き方が変わって固定している版を読み落とすと、そのツールは確かめられないまま成功になる。
// 実際のファイルから、固定しているツールをすべて読めることを確かめる（docs/decisions/0007）
test("リポジトリで固定しているツールを、すべて読み取れる", () => {
  const pinned = pinnedTools({
    miseLock: read("mise.lock"),
    workflows: readdirSync(workflowsDir)
      .filter((f) => f.endsWith(".yml"))
      .map((f) => readFileSync(path.join(workflowsDir, f), "utf8")),
    compose: read("compose.yaml"),
  });
  expect(new Set(pinned.map((p) => p.tool))).toEqual(
    new Set([
      "node",
      "pnpm",
      "betterleaks",
      "shellcheck",
      "lychee",
      "mise",
      "gh-actions-lock",
      "floci",
    ]),
  );
});

test("Node.js 以外のツールは、どれも勧告の情報源が決まっている", () => {
  const tools = pinnedTools({
    miseLock: read("mise.lock"),
    workflows: readdirSync(workflowsDir)
      .filter((f) => f.endsWith(".yml"))
      .map((f) => readFileSync(path.join(workflowsDir, f), "utf8")),
    compose: read("compose.yaml"),
  })
    .map((p) => p.tool)
    .filter((t) => t !== "node");
  expect(tools.filter((t) => TOOLS[t] === undefined)).toEqual([]);
});
