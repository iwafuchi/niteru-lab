import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = path.join(import.meta.dirname, "../..");
const workflow = readFileSync(path.join(ROOT, ".github/workflows/deploy.yml"), "utf8");

/** deploy.yml の push の paths に書いたパターン。YAML のライブラリは入れず、この書き方だけを読む */
function pushPaths() {
  const block =
    /^ {2}push:\n {4}branches: \[main\]\n(?: {4}#.*\n)* {4}paths:\n((?: {6}.*\n)+)/m.exec(workflow);
  return (block?.[1] ?? "")
    .split("\n")
    .map((line) => /^ {6}- "(.+)"$/.exec(line)?.[1])
    .filter((pattern) => pattern !== undefined);
}

/** GitHub の paths のパターンを正規表現にする（このワークフローで使う * と ** だけ） */
function toRegExp(pattern: string) {
  const source = pattern
    .split(/(\*\*|\*)/)
    .map((part) => {
      if (part === "**") return ".*";
      return part === "*" ? "[^/]*" : part.replaceAll(/[.+?^${}()|[\]\\]/g, String.raw`\$&`);
    })
    .join("");
  return new RegExp(`^${source}$`);
}

/** main への push でこのファイルが変わったら、デプロイするか。GitHub と同じく、最後に一致したパターンで決まる */
function deploys(file: string) {
  let matched = false;
  for (const pattern of pushPaths()) {
    const negated = pattern.startsWith("!");
    if (toRegExp(negated ? pattern.slice(1) : pattern).test(file)) matched = !negated;
  }
  return matched;
}

describe("main への push で Dev にデプロイするかの条件", () => {
  test.each([
    "src/app.ts",
    "infra/lib/niteru-lab-stack.ts",
    "pnpm-lock.yaml",
    "cdk.json",
    "tsconfig.json",
    "mise.lock",
    "scripts/cdk-deploy-ci.sh",
    ".github/workflows/deploy.yml",
    // 壊れた e2e テストに、次の関係のないデプロイまで気づけないと、そのデプロイが戻されてしまう
    "test/e2e/api.test.ts",
    // 知らない種類のファイル
    "something/new.yaml",
    "src/docs/helper.ts",
  ])("%s が変わったらデプロイする", (file) => {
    expect(deploys(file)).toBe(true);
  });

  test.each([
    "README.md",
    "docs/decisions/0005-deploy-with-actions.md",
    "docs/images/flow.png",
    "test/unit/normalize.test.ts",
    "test/e2e/README.md",
    ".claude/skills/dependabot/SKILL.md",
    ".github/dependabot.yml",
    "lychee.toml",
    ".markdownlint-cli2.jsonc",
  ])("%s だけが変わったときはデプロイしない", (file) => {
    expect(deploys(file)).toBe(false);
  });

  // 「デプロイしたものに関わらないファイル」の一覧が、2 か所で食い違わないようにする
  test("e2e テストのほかは、Floci での動作確認が要るかの判定と一致する", () => {
    const files = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
      .split("\n")
      .filter((file) => file !== "" && !file.startsWith("test/e2e/"));
    // 関わるファイルだけを残す判定を、1 つの bash でまとめて行う
    const script = `while IFS= read -r file; do
      [ "$(printf '%s' "$file" | scripts/smoke-needed.sh)" = true ] && printf '%s\\n' "$file"
    done; true`;
    const smoke = spawnSync("bash", ["-c", script], {
      cwd: ROOT,
      input: `${files.join("\n")}\n`,
      encoding: "utf8",
    });
    expect(smoke.status).toBe(0);
    expect(files.filter((file) => deploys(file))).toEqual(smoke.stdout.trimEnd().split("\n"));
  });
});

// push では inputs が空になる。真偽値の入力に空を渡さない
test("push で起動したときは、戻す練習をしない", () => {
  expect(workflow).toContain(`drill: \${{ inputs.drill || false }}`);
});
