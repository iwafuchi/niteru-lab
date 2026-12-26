import { describe, expect, test } from "vitest";
import {
  dependencyChanges,
  findAutoMergeBlockers,
  hasAutoMergeReservation,
  imageChanges,
  lockPackageNames,
  updateType,
} from "../../scripts/dependabot-auto-merge";

const DIGEST = `sha256:${"a".repeat(64)}`;
const DIGEST2 = `sha256:${"b".repeat(64)}`;

function compose(image: string) {
  return `services:\n  floci:\n    image: ${image}\n`;
}

describe("版の変化の種類", () => {
  test.each([
    ["4.13.18", "4.13.20", "patch"],
    ["2.277.0", "2.278.0", "minor"],
    ["0.78.0", "0.79.0", "minor"],
    ["1.93.0", "2.0.0", "major"],
    ["^24.19.2", "^24.20.0", "minor"],
    ["2.4.0", "2.5.0", "minor"],
    ["v5.2.9", "v5.3.0", "minor"],
  ])("%s → %s は %s", (from, to, type) => {
    expect(updateType(from, to)).toBe(type);
  });

  test.each([
    ["プレリリース", "5.0.0", "5.1.0-rc.1"],
    ["版が下がる", "4.13.20", "4.13.18"],
    ["同じ版", "4.13.18", "4.13.18"],
    ["版の形でない", "latest", "4.13.18"],
  ])("%sは判定できない（unknown）", (_label, from, to) => {
    expect(updateType(from, to)).toBe("unknown");
  });
});

describe("package.json の直接の依存の変化", () => {
  test("版が変わった依存を返す", () => {
    expect(
      dependencyChanges(
        { dependencies: { hono: "4.13.18" }, devDependencies: { vitest: "5.1.0" } },
        { dependencies: { hono: "4.13.20" }, devDependencies: { vitest: "5.1.0" } },
      ),
    ).toEqual({
      updated: [{ name: "hono", from: "4.13.18", to: "4.13.20" }],
      added: [],
      removed: [],
    });
  });

  test("増えた依存と、なくなった依存も返す", () => {
    expect(
      dependencyChanges(
        { dependencies: { hono: "4.13.18" } },
        { dependencies: { hono: "4.13.18", zod: "4.6.7" }, devDependencies: {} },
      ).added,
    ).toEqual(["zod"]);
    expect(dependencyChanges({ devDependencies: { tsx: "4.23.15" } }, {}).removed).toEqual(["tsx"]);
  });

  test("pnpm.overrides と optionalDependencies も見る", () => {
    expect(
      dependencyChanges(
        { pnpm: { overrides: { esbuild: "0.28.2" } }, optionalDependencies: { a: "1.0.0" } },
        { pnpm: { overrides: { esbuild: "0.29.0" } }, optionalDependencies: { a: "1.0.1" } },
      ).updated,
    ).toEqual([
      { name: "a", from: "1.0.0", to: "1.0.1" },
      { name: "esbuild", from: "0.28.2", to: "0.29.0" },
    ]);
  });
});

describe("compose.yaml のイメージの変化", () => {
  test("タグが変わったイメージを返す", () => {
    expect(
      imageChanges(compose(`floci/floci:2.4.0@${DIGEST}`), compose(`floci/floci:2.5.0@${DIGEST2}`)),
    ).toEqual({
      updated: [{ name: "floci/floci", from: "2.4.0", to: "2.5.0" }],
      added: [],
      removed: [],
    });
  });

  test("タグが同じで digest だけが変わったら、判定できない更新として返す（タグの付け替えの疑い）", () => {
    expect(
      imageChanges(compose(`floci/floci:2.4.0@${DIGEST}`), compose(`floci/floci:2.4.0@${DIGEST2}`))
        .updated,
    ).toEqual([{ name: "floci/floci", from: "2.4.0", to: "2.4.0" }]);
  });

  test("増えたイメージを返す", () => {
    expect(
      imageChanges(
        compose(`floci/floci:2.4.0@${DIGEST}`),
        `${compose(`floci/floci:2.4.0@${DIGEST}`)}  other:\n    image: redis:7.0.0@${DIGEST}\n`,
      ).added,
    ).toEqual(["redis"]);
  });
});

describe("lockfile のパッケージ名", () => {
  test("すべての文書の packages からパッケージ名を集める（版は除く）", () => {
    const lock = [
      "lockfileVersion: '9.0'",
      "packages:",
      "  '@pnpm/exe.linux-x64@12.18.0':",
      "    resolution: {integrity: sha512-x}",
      "snapshots:",
      "  '@pnpm/exe.linux-x64@12.18.0': {}",
      "---",
      "lockfileVersion: '9.0'",
      "packages:",
      "  '@hono/node-server@2.1.11':",
      "    resolution: {integrity: sha512-y}",
      "  hono@4.13.20:",
      "    resolution: {integrity: sha512-z}",
      "snapshots:",
      "  hono@4.13.20: {}",
      "  only-in-snapshots@1.0.0: {}",
    ].join("\n");
    expect([...lockPackageNames(lock)].toSorted()).toEqual([
      "@hono/node-server",
      "@pnpm/exe.linux-x64",
      "hono",
    ]);
  });
});

describe("自動マージの予約の有無", () => {
  test("GitHub の API の auto_merge に中身があれば、予約されている", () => {
    const autoMerge = { enabled_by: { login: "github-actions[bot]" }, merge_method: "rebase" };
    expect(hasAutoMergeReservation({ number: 1, auto_merge: autoMerge })).toBe(true);
  });

  test("auto_merge が null なら、予約されていない", () => {
    expect(hasAutoMergeReservation({ number: 1, auto_merge: null })).toBe(false);
  });

  test.each([
    ["auto_merge の欄がない", { number: 1 }],
    ["PR の形でない", "Not Found"],
  ])("%sときは、予約なしとみなさずに失敗する", (_label, response) => {
    expect(() => hasAutoMergeReservation(response)).toThrow("Invalid input");
  });
});

describe("自動マージを止める理由", () => {
  const dependabotCommit = { author: "dependabot[bot]", verified: true, parents: 1 };
  const eligible = {
    author: "dependabot[bot]",
    commits: [dependabotCommit],
    files: ["package.json", "pnpm-lock.yaml"],
    dependencies: {
      updated: [{ name: "hono", from: "4.13.18", to: "4.13.20" }],
      added: [],
      removed: [],
    },
    images: { updated: [], added: [], removed: [] },
    newPackages: [],
  };

  test("npm のパッチ更新で、条件をすべて満たせば止めない", () => {
    expect(findAutoMergeBlockers(eligible)).toEqual([]);
  });

  test("Docker のマイナー更新で、条件をすべて満たせば止めない", () => {
    expect(
      findAutoMergeBlockers({
        ...eligible,
        files: ["compose.yaml"],
        dependencies: { updated: [], added: [], removed: [] },
        images: {
          updated: [{ name: "floci/floci", from: "2.4.0", to: "2.5.0" }],
          added: [],
          removed: [],
        },
      }),
    ).toEqual([]);
  });

  test("「Update branch」で入ったマージコミット（親が 2 つ）は、作者を問わない", () => {
    expect(
      findAutoMergeBlockers({
        ...eligible,
        commits: [dependabotCommit, { author: "iwafuchi", verified: true, parents: 2 }],
      }),
    ).toEqual([]);
  });

  test.each([
    [
      "PR の作者が Dependabot でない",
      { author: "someone" },
      "PR の作者が dependabot[bot] でない: someone",
    ],
    [
      "Dependabot 以外のコミットがある",
      { commits: [dependabotCommit, { author: "someone", verified: true, parents: 1 }] },
      "Dependabot の署名済みのコミットでないものがある",
    ],
    [
      "署名が検証できないコミットがある",
      { commits: [{ author: "dependabot[bot]", verified: false, parents: 1 }] },
      "Dependabot の署名済みのコミットでないものがある",
    ],
    [
      "依存のファイル以外が変わった",
      { files: ["package.json", ".github/workflows/ci.yml"] },
      "依存のファイル以外が変わった: .github/workflows/ci.yml",
    ],
    [
      "メジャー更新が含まれる",
      {
        dependencies: {
          updated: [
            { name: "hono", from: "4.13.18", to: "4.13.20" },
            { name: "oxlint", from: "1.94.0", to: "2.0.0" },
          ],
          added: [],
          removed: [],
        },
      },
      "マイナー・パッチ以外の更新がある: oxlint 1.94.0 → 2.0.0（major）",
    ],
    [
      "判定できない更新が含まれる",
      {
        files: ["compose.yaml"],
        dependencies: { updated: [], added: [], removed: [] },
        images: {
          updated: [{ name: "floci/floci", from: "2.4.0", to: "2.4.0" }],
          added: [],
          removed: [],
        },
      },
      "マイナー・パッチ以外の更新がある: floci/floci 2.4.0 → 2.4.0（unknown）",
    ],
    [
      "直接の依存が増えた",
      { dependencies: { updated: [], added: ["zod"], removed: [] } },
      "直接の依存が増えた、またはなくなった: zod",
    ],
    [
      "イメージが増えた",
      { images: { updated: [], added: ["redis"], removed: [] } },
      "イメージが増えた、またはなくなった: redis",
    ],
    [
      "lockfile に新しいパッケージが増えた",
      { newPackages: ["evil-package"] },
      "lockfile に新しいパッケージが増えた: evil-package",
    ],
    [
      "更新が 1 つも見つからない",
      { dependencies: { updated: [], added: [], removed: [] } },
      "依存の更新が見つからない",
    ],
    ["コミットがない", { commits: [] }, "Dependabot のコミットがない"],
  ])("%sなら止める", (_label, change, reason) => {
    expect(findAutoMergeBlockers({ ...eligible, ...change })).toContain(reason);
  });
});
