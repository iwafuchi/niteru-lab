import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, test } from "vitest";

const SCRIPT = path.join(import.meta.dirname, "../../scripts/smoke-needed.sh");

/** 変わったファイルの一覧を渡し、Floci での動作確認が要るか（true / false）を返す */
function needed(files: string[]) {
  const result = spawnSync("bash", [SCRIPT], { input: files.join("\n"), encoding: "utf8" });
  expect(result.status).toBe(0);
  return result.stdout.trim();
}

// CI の Floci smoke test のジョブが、Floci を起動するかの判定。
// 関係しないと分かっているファイルだけが変わったときに限って省き、それ以外は必ず動かす
describe("Floci での動作確認が要るかの判定", () => {
  test.each([
    ["ドキュメント", ["docs/dependabot.md", "README.md", "CLAUDE.md"]],
    ["判断の記録", ["docs/decisions/0006-dependabot-auto-merge.md"]],
    ["テスト", ["test/unit/normalize.test.ts", "test/integration/app.test.ts"]],
    ["Claude Code のスキル", [".claude/skills/dependabot/SKILL.md"]],
    [
      "検査の設定",
      [".oxlintrc.json", ".oxfmtrc.json", "commitlint.config.ts", "lefthook.yml", ".lefthookrc"],
    ],
    [
      "その他の設定",
      [
        "lychee.toml",
        ".markdownlint-cli2.jsonc",
        ".betterleaks.toml",
        "vitest.config.ts",
        ".gitignore",
      ],
    ],
    ["GitHub の設定", [".github/dependabot.yml", ".github/pull_request_template.md"]],
  ])("%sだけが変わったときは要らない", (_label, files) => {
    expect(needed(files)).toBe("false");
  });

  test.each([
    ["アプリのコード", "src/app.ts"],
    ["インフラのコード", "infra/lib/niteru-lab-stack.ts"],
    ["依存", "pnpm-lock.yaml"],
    ["package.json", "package.json"],
    ["pnpm の設定", "pnpm-workspace.yaml"],
    ["Floci の設定", "compose.yaml"],
    ["CDK の設定", "cdk.json"],
    ["型の設定（バンドルが読む）", "tsconfig.json"],
    ["ツールの版（Node.js など）", "mise.lock"],
    ["動作確認のスクリプト", "scripts/floci-smoke.ts"],
    ["CI のワークフロー", ".github/workflows/ci.yml"],
    ["Action の固定", ".github/workflows/actions.lock"],
    ["判定のスクリプト自体", "scripts/smoke-needed.sh"],
    ["知らない種類のファイル", "something/new.yaml"],
  ])("%sが変わったときは要る", (_label, file) => {
    expect(needed(["docs/README.md", file])).toBe("true");
  });

  test("変わったファイルが分からない（空）ときは、念のため動かす", () => {
    expect(needed([])).toBe("true");
  });

  test("ディレクトリ名の途中が一致するだけのファイルは、関係しないとみなさない", () => {
    expect(needed(["src/docs/helper.ts"])).toBe("true");
    expect(needed(["infra/test/stack.ts"])).toBe("true");
  });
});
