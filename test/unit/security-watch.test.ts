import { describe, expect, test } from "vitest";
import {
  advisoryFindings,
  applyIgnores,
  inRange,
  nodeFindings,
  pinnedTools,
} from "../../scripts/security-watch";

describe("影響範囲の判定", () => {
  test.each([
    ["12.9.0", ">= 12.0.0 <12.10.0", true],
    ["12.18.0", ">= 12.0.0 <12.10.0", false],
    ["2026.10.13", "< 2026.10.14", true],
    ["2026.11.4", "< 2026.10.14", false],
    ["2026.9.18", "<= 2026.9.18", true],
    ["1.5.0", ">= 1.1.0, < 2.2.0", true],
    ["2.2.0", ">= 1.1.0, < 2.2.0", false],
    ["8.0.5", "<7.33.4 || >=8.0.0 <8.6.8", true],
    ["7.40.0", "<7.33.4 || >=8.0.0 <8.6.8", false],
    ["10.5.0", ">10.0.0 <10.26.0", true],
    ["10.0.0", ">10.0.0 <10.26.0", false],
    ["0.0.0", "0.0.0", true],
    ["0.4.1", "v0.4.1", true],
    ["v0.4.1", "< 0.5.0", true],
  ])("%s は「%s」に入るか：%s", (version, range, expected) => {
    expect(inRange(version, range)).toBe(expected);
  });

  test.each([["latest"], ["*"], [""]])(
    "読めない範囲（%s）は、安全側に倒して「入る」とする",
    (range) => {
      expect(inRange("1.0.0", range)).toBe(true);
    },
  );
});

describe("固定している版を集める", () => {
  const files = {
    miseLock: [
      "lockfile_version = 4",
      '[[tools."github:lycheeverse/lychee"]]',
      'version = "0.24.2"',
      "[[tools.gitleaks]]",
      'version = "8.30.1"',
      "[[tools.node]]",
      'version = "24.22.3"',
      "[[tools.pnpm]]",
      'version = "12.18.0"',
    ].join("\n"),
    workflows: [
      "      - uses: jdx/mise-action@v5.3.0\n        with:\n          version: 2026.11.4\n",
      '          gh release download "$VERSION" --repo github/gh-actions-lock\n        env:\n          VERSION: v0.4.1\n',
    ],
    compose: "services:\n  floci:\n    image: floci/floci:2.5.0@sha256:abc\n",
  };

  test("mise.lock、ワークフロー、compose.yaml から、ツールと版を集める", () => {
    expect(pinnedTools(files)).toEqual([
      { tool: "lychee", version: "0.24.2", source: "mise.lock" },
      { tool: "gitleaks", version: "8.30.1", source: "mise.lock" },
      { tool: "node", version: "24.22.3", source: "mise.lock" },
      { tool: "pnpm", version: "12.18.0", source: "mise.lock" },
      { tool: "mise", version: "2026.11.4", source: "workflows" },
      { tool: "gh-actions-lock", version: "v0.4.1", source: "workflows" },
      { tool: "floci", version: "2.5.0", source: "compose.yaml" },
    ]);
  });

  test("compose.yaml の知らないイメージも、イメージの名前をツールとして集める（情報源がなければ失敗させるため）", () => {
    expect(
      pinnedTools({
        ...files,
        compose: `${files.compose}  cache:\n    image: redis:7.4.0@sha256:def\n`,
      }).filter((t) => t.source === "compose.yaml"),
    ).toEqual([
      { tool: "floci", version: "2.5.0", source: "compose.yaml" },
      { tool: "redis", version: "7.4.0", source: "compose.yaml" },
    ]);
  });

  test("ワークフローで mise の版が食い違っていれば、両方を集める", () => {
    expect(
      pinnedTools({
        ...files,
        workflows: ["version: 2026.11.4\n", "version: 2026.10.1\n"],
      }).filter((t) => t.tool === "mise"),
    ).toEqual([
      { tool: "mise", version: "2026.10.1", source: "workflows" },
      { tool: "mise", version: "2026.11.4", source: "workflows" },
    ]);
  });
});

function advisory(
  vulnerabilities: { name: string; range: string; patched?: string }[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ghsa_id: "GHSA-aaaa-bbbb-cccc",
    severity: "critical",
    summary: "something bad",
    html_url: "https://github.com/pnpm/pnpm/security/advisories/GHSA-aaaa-bbbb-cccc",
    withdrawn_at: null,
    vulnerabilities: vulnerabilities.map((v) => ({
      package: { ecosystem: "npm", name: v.name },
      vulnerable_version_range: v.range,
      patched_versions: v.patched ?? null,
    })),
    ...extra,
  };
}

describe("勧告の判定", () => {
  test("対象のパッケージの範囲に入っていれば、見つかったことにする", () => {
    expect(
      advisoryFindings({ tool: "pnpm", version: "12.9.0", packages: ["pnpm", "@pnpm/exe"] }, [
        advisory([{ name: "pnpm", range: ">= 12.0.0 <12.10.0", patched: "12.10.0" }]),
      ]),
    ).toEqual({
      findings: [
        {
          id: "GHSA-aaaa-bbbb-cccc",
          tool: "pnpm",
          version: "12.9.0",
          severity: "critical",
          summary: "something bad",
          patched: "12.10.0",
          url: "https://github.com/pnpm/pnpm/security/advisories/GHSA-aaaa-bbbb-cccc",
        },
      ],
      skippedPackages: [],
    });
  });

  test("範囲に上限がなくても、直った版以降なら見つからない（mise の勧告の書き方）", () => {
    expect(
      advisoryFindings({ tool: "mise", version: "2026.11.4", packages: ["mise"] }, [
        advisory([{ name: "mise", range: ">= 2025.9.13", patched: "2026.10.0" }]),
      ]).findings,
    ).toEqual([]);
  });

  test("直った版が別の系列だけなら、範囲に入る版は見つかったことにする", () => {
    expect(
      advisoryFindings({ tool: "pnpm", version: "11.5.0", packages: ["@pnpm/exe"] }, [
        advisory([{ name: "@pnpm/exe", range: ">=11.0.0 <11.28.8", patched: ">=10.34.8 <11.0.0" }]),
      ]).findings,
    ).toHaveLength(1);
  });

  test("パッケージの名前がない範囲は、見落とさないよう対象とする", () => {
    expect(
      advisoryFindings({ tool: "pnpm", version: "12.9.0", packages: ["pnpm"] }, [
        advisory([{ name: "", range: "< 13.0.0" }]),
      ]).findings,
    ).toHaveLength(1);
  });

  test("範囲の外なら見つからない", () => {
    expect(
      advisoryFindings({ tool: "pnpm", version: "12.18.0", packages: ["pnpm"] }, [
        advisory([{ name: "pnpm", range: ">= 12.0.0 <12.10.0" }]),
      ]).findings,
    ).toEqual([]);
  });

  test("別のパッケージの範囲は使わず、名前をログ用に返す（mise の勧告に mise-sigstore が混ざる例）", () => {
    expect(
      advisoryFindings({ tool: "mise", version: "2026.9.18", packages: ["mise"] }, [
        advisory([
          { name: "mise", range: ">= 2025.9.13", patched: "2026.10.0" },
          { name: "mise-sigstore", range: ">= 0.1.0" },
        ]),
      ]),
    ).toEqual({
      findings: [
        expect.objectContaining({ id: "GHSA-aaaa-bbbb-cccc", tool: "mise", patched: "2026.10.0" }),
      ],
      skippedPackages: ["mise-sigstore"],
    });
  });

  test("取り下げられた勧告は使わない", () => {
    expect(
      advisoryFindings({ tool: "pnpm", version: "12.9.0", packages: ["pnpm"] }, [
        advisory([{ name: "pnpm", range: "< 13.0.0" }], { withdrawn_at: "2026-11-01T00:00:00Z" }),
      ]).findings,
    ).toEqual([]);
  });
});

describe("Node.js のセキュリティリリース", () => {
  const index = [
    { version: "v26.13.1", security: true },
    { version: "v24.23.0", security: false },
    { version: "v24.22.3", security: true },
    { version: "v24.22.2", security: false },
    { version: "v24.22.1", security: true },
  ];

  test("同じメジャーで、固定している版より新しいセキュリティリリースがあれば見つかったことにする", () => {
    expect(nodeFindings("24.22.2", index)).toEqual([
      {
        id: "nodejs-v24.22.3",
        tool: "node",
        version: "24.22.2",
        severity: "security-release",
        summary: "Node.js のセキュリティリリース v24.22.3 がある",
        patched: "24.22.3",
        url: "https://nodejs.org/en/blog/release/v24.22.3",
      },
    ]);
  });

  test("最新のセキュリティリリース以降なら見つからない（セキュリティでない新しい版は求めない）", () => {
    expect(nodeFindings("24.22.3", index)).toEqual([]);
  });

  test("別のメジャーのセキュリティリリースは見ない", () => {
    expect(nodeFindings("24.22.3", index).some((f) => f.patched?.startsWith("26."))).toBe(false);
  });
});

describe("無視の一覧", () => {
  const finding = {
    id: "GHSA-aaaa-bbbb-cccc",
    tool: "pnpm",
    version: "12.9.0",
    severity: "high",
    summary: "s",
    patched: null,
    url: "u",
  };

  test("期限内の無視は、見つかったものから外す", () => {
    expect(
      applyIgnores(
        [finding],
        [{ id: "GHSA-aaaa-bbbb-cccc", reason: "直った版がない", until: "2026-12-31" }],
        "2026-12-02",
      ),
    ).toEqual({ findings: [], expired: [], unused: [] });
  });

  test("期限を過ぎた無視は効かず、期限切れとして返す", () => {
    const ignore = { id: "GHSA-aaaa-bbbb-cccc", reason: "直った版がない", until: "2026-12-01" };
    expect(applyIgnores([finding], [ignore], "2026-12-02")).toEqual({
      findings: [finding],
      expired: [ignore],
      unused: [],
    });
  });

  test("当たらない無視は、消し忘れとして返す", () => {
    const ignore = { id: "GHSA-zzzz-zzzz-zzzz", reason: "r", until: "2026-12-31" };
    expect(applyIgnores([], [ignore], "2026-12-02").unused).toEqual([ignore]);
  });
});
