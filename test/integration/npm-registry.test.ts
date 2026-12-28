import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const ROOT = path.join(import.meta.dirname, "../..");

// 設定が消えたり効かなくなったりしても、npm の公式のレジストリから入るだけで、install は成功してしまう。
// pnpm が実際に使う値を確かめる（docs/decisions/0014）
test("npm パッケージを Takumi Guard 経由で取得する", () => {
  // 障害のときに環境変数で外している場合や、pnpm が引き継ぐ値に左右されないようにする
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^p?npm_config_registry$/i.test(name)),
  );
  const result = spawnSync("pnpm", ["config", "get", "registry"], {
    cwd: ROOT,
    env,
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
  expect(result.stdout.trim()).toBe("https://npm.flatt.tech/");
});

/** 取得先を URL や git で固定している resolution を返す。普通のパッケージは integrity（と、任意の付加情報）だけを持つ */
function fixedSources(lockfile: string) {
  return [...lockfile.matchAll(/^ +resolution: \{(.*)\}$/gm)]
    .map((match) => match[1] ?? "")
    .filter((resolution) => /\b(?:tarball|repo|url|directory):/.test(resolution));
}

// lockfile に取得先の URL が入ると、そのパッケージだけ Guard を通らない
test("lockfile に、取得先を固定したパッケージがない", () => {
  const lockfile = readFileSync(path.join(ROOT, "pnpm-lock.yaml"), "utf8");
  expect(lockfile).toMatch(/^ +resolution: \{integrity: /m);
  expect(fixedSources(lockfile)).toEqual([]);
});

test("取得先の固定だけを見つけ、非推奨のメッセージにある URL は見逃す", () => {
  const tarball = "    resolution: {integrity: sha512-x, tarball: https://example.com/x.tgz}";
  const git = "    resolution: {commit: abc, repo: https://example.com/x.git, type: git}";
  const deprecated =
    "    resolution: {integrity: sha512-x}\n    deprecated: see https://example.com/";
  expect(fixedSources(tarball)).toHaveLength(1);
  expect(fixedSources(git)).toHaveLength(1);
  expect(fixedSources(deprecated)).toEqual([]);
});
