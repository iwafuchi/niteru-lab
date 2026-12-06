import { describe, expect, test } from "vitest";
import { lockPackages } from "../../scripts/pnpm-lock";

describe("pnpm-lock.yaml のパッケージと版", () => {
  test("すべての文書の packages から、名前ごとに版を集める（snapshots は使わない）", () => {
    const lock = [
      "lockfileVersion: '9.0'",
      "packages:",
      "  '@pnpm/exe.linux-x64@12.18.0':",
      "    resolution: {integrity: sha512-x}",
      "snapshots:",
      "  only-in-snapshots@1.0.0: {}",
      "---",
      "lockfileVersion: '9.0'",
      "packages:",
      "  '@hono/node-server@2.1.11':",
      "    resolution: {integrity: sha512-y}",
      "  brace-expansion@1.1.12:",
      "    resolution: {integrity: sha512-z}",
      "  brace-expansion@2.0.2:",
      "    resolution: {integrity: sha512-w}",
      "snapshots:",
      "  brace-expansion@2.0.2: {}",
    ].join("\n");
    expect(lockPackages(lock)).toEqual(
      new Map([
        ["@pnpm/exe.linux-x64", new Set(["12.18.0"])],
        ["@hono/node-server", new Set(["2.1.11"])],
        ["brace-expansion", new Set(["1.1.12", "2.0.2"])],
      ]),
    );
  });
});
