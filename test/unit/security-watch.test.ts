import { describe, expect, test } from "vitest";
import {
  advisoryFindings,
  alertFindings,
  applyIgnores,
  inRange,
  nodeFindings,
  openAlertsUrl,
  pinnedTools,
  workflowActions,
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

  test.each([["3d3c42e5aac5ba805825da76410c181273ba90b1"], ["main"]])(
    "版の形でない版（%s。コミットの SHA など）は、安全側に倒して「入る」とする",
    (version) => {
      expect(inRange(version, "< 7.0.2")).toBe(true);
    },
  );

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
      "[[tools.betterleaks]]",
      'version = "2.0.3"',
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
      { tool: "betterleaks", version: "2.0.3", source: "mise.lock" },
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
      advisoryFindings(
        { tool: "pnpm", version: "12.9.0", packages: ["pnpm", "@pnpm/exe"], unrelated: [] },
        [advisory([{ name: "pnpm", range: ">= 12.0.0 <12.10.0", patched: "12.10.0" }])],
      ),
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
      unknownPackages: [],
    });
  });

  test("範囲に上限がなくても、直った版以降なら見つからない（mise の勧告の書き方）", () => {
    expect(
      advisoryFindings({ tool: "mise", version: "2026.11.4", packages: ["mise"], unrelated: [] }, [
        advisory([{ name: "mise", range: ">= 2025.9.13", patched: "2026.10.0" }]),
      ]).findings,
    ).toEqual([]);
  });

  test("直った版が別の系列だけなら、範囲に入る版は見つかったことにする", () => {
    expect(
      advisoryFindings(
        { tool: "pnpm", version: "11.5.0", packages: ["@pnpm/exe"], unrelated: [] },
        [
          advisory([
            { name: "@pnpm/exe", range: ">=11.0.0 <11.28.8", patched: ">=10.34.8 <11.0.0" },
          ]),
        ],
      ).findings,
    ).toHaveLength(1);
  });

  test("パッケージの名前がない範囲は、見落とさないよう対象とする", () => {
    expect(
      advisoryFindings({ tool: "pnpm", version: "12.9.0", packages: ["pnpm"], unrelated: [] }, [
        advisory([{ name: "", range: "< 13.0.0" }]),
      ]).findings,
    ).toHaveLength(1);
  });

  test("範囲の外なら見つからない", () => {
    expect(
      advisoryFindings({ tool: "pnpm", version: "12.18.0", packages: ["pnpm"], unrelated: [] }, [
        advisory([{ name: "pnpm", range: ">= 12.0.0 <12.10.0" }]),
      ]).findings,
    ).toEqual([]);
  });

  test("関係ないと分かっているパッケージの範囲は使わない（mise の勧告に mise-sigstore が混ざる例）", () => {
    expect(
      advisoryFindings(
        { tool: "mise", version: "2026.9.18", packages: ["mise"], unrelated: ["mise-sigstore"] },
        [
          advisory([
            { name: "mise", range: ">= 2025.9.13", patched: "2026.10.0" },
            { name: "mise-sigstore", range: ">= 0.1.0" },
          ]),
        ],
      ),
    ).toEqual({
      findings: [
        expect.objectContaining({ id: "GHSA-aaaa-bbbb-cccc", tool: "mise", patched: "2026.10.0" }),
      ],
      unknownPackages: [],
    });
    // 本体は直った版以降で、関係ないパッケージの範囲だけに当たる場合は、見つからない
    expect(
      advisoryFindings(
        { tool: "mise", version: "2026.11.4", packages: ["mise"], unrelated: ["mise-sigstore"] },
        [
          advisory([
            { name: "mise", range: ">= 2025.9.13", patched: "2026.10.0" },
            { name: "mise-sigstore", range: ">= 0.1.0" },
          ]),
        ],
      ).findings,
    ).toEqual([]);
  });

  test("どちらの一覧にもないパッケージ名は、知らない名前として返す（上流が名前を変えたときに気づくため）", () => {
    expect(
      advisoryFindings(
        {
          tool: "floci",
          version: "2.5.0",
          packages: ["io.github.hectorvent:floci"],
          unrelated: [],
        },
        [advisory([{ name: "io.floci:floci", range: "< 2.6.0", patched: "2.6.0" }])],
      ),
    ).toEqual({ findings: [], unknownPackages: ["io.floci:floci"] });
  });

  test("取り下げられた勧告は使わない", () => {
    expect(
      advisoryFindings({ tool: "pnpm", version: "12.9.0", packages: ["pnpm"], unrelated: [] }, [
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

function alert(ecosystem: string, name: string, range: string, patched: string | null) {
  return {
    html_url: "https://github.com/iwafuchi/niteru-lab/security/dependabot/1",
    dependency: { package: { ecosystem, name } },
    security_advisory: { ghsa_id: "GHSA-1111-2222-3333", severity: "high", summary: "bad" },
    security_vulnerability: {
      vulnerable_version_range: range,
      first_patched_version: patched === null ? null : { identifier: patched },
    },
  };
}

describe("Dependabot のアラート（検査する版の中身で判定する）", () => {
  const contents = {
    npm: new Map([
      ["hono", new Set(["4.13.18"])],
      ["brace-expansion", new Set(["1.1.12", "2.0.2"])],
    ]),
    actions: new Map([["actions/checkout", new Set(["v7.0.1"])]]),
  };

  test("深刻度で絞らずに、開いているアラートをすべて取る", () => {
    const { searchParams } = new URL(openAlertsUrl("iwafuchi/niteru-lab"));
    expect(searchParams.get("state")).toBe("open");
    expect(searchParams.has("severity")).toBe(false);
  });

  test("影響する版がまだ lockfile にあれば、見つかったことにする", () => {
    expect(alertFindings([alert("npm", "hono", "< 4.13.20", "4.13.20")], contents)).toEqual([
      {
        id: "GHSA-1111-2222-3333",
        tool: "hono",
        version: "4.13.18",
        severity: "high",
        summary: "bad",
        patched: "4.13.20",
        url: "https://github.com/iwafuchi/niteru-lab/security/dependabot/1",
      },
    ]);
  });

  test("直す PR で版が上がっていれば、アラートが開いていても見つからない", () => {
    expect(alertFindings([alert("npm", "hono", "< 4.13.18", "4.13.18")], contents)).toEqual([]);
  });

  test("パッケージが lockfile からなくなっていれば見つからない", () => {
    expect(alertFindings([alert("npm", "left-pad", "< 2.0.0", "2.0.0")], contents)).toEqual([]);
  });

  test("同じパッケージの複数の版のうち、影響する版だけを見つける", () => {
    expect(
      alertFindings([alert("npm", "brace-expansion", "< 1.1.13", "1.1.13")], contents).map(
        (f) => f.version,
      ),
    ).toEqual(["1.1.12"]);
  });

  test("範囲に上限がなくても、直った版以降なら見つからない", () => {
    expect(alertFindings([alert("npm", "hono", ">= 4.0.0", "4.13.18")], contents)).toEqual([]);
  });

  test("GitHub Actions のアラートは、ワークフローで使っている版で判定する", () => {
    expect(
      alertFindings([alert("actions", "actions/checkout", "< 7.0.2", "7.0.2")], contents).map(
        (f) => f.version,
      ),
    ).toEqual(["v7.0.1"]);
    expect(
      alertFindings([alert("actions", "actions/checkout", "< 7.0.1", "7.0.1")], contents),
    ).toEqual([]);
  });

  test("中身で判定できないエコシステムのアラートは、見落とさないよう見つかったことにする", () => {
    expect(alertFindings([alert("pip", "requests", "< 2.0.0", "2.0.0")], contents)).toEqual([
      expect.objectContaining({ tool: "requests", version: "< 2.0.0" }),
    ]);
  });
});

describe("ワークフローで使っている Action と版", () => {
  test("uses の名前と版を集める（サブディレクトリの Action は、リポジトリの名前にまとめる）", () => {
    expect(
      workflowActions([
        "      - uses: actions/checkout@v7.0.1\n      - uses: jdx/mise-action@v5.3.0 # comment\n",
        "    uses: google/osv-scanner-action/.github/workflows/osv-scanner-reusable.yml@v2.7.1\n",
      ]),
    ).toEqual(
      new Map([
        ["actions/checkout", new Set(["v7.0.1"])],
        ["jdx/mise-action", new Set(["v5.3.0"])],
        ["google/osv-scanner-action", new Set(["v2.7.1"])],
      ]),
    );
  });
});
