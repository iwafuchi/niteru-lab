// Dependabot が見ない依存（mise のツール、CI に固定したバイナリ、Floci）と、Dependabot のアラートを
// 確かめ、固定している版に影響する脆弱性があれば失敗する（docs/decisions/0007）。
// 判定は純粋な関数にして unit テストで守り、ファイルと API から値を集める部分は main に置く
import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { lockPackages } from "./pnpm-lock";

interface Pinned {
  tool: string;
  version: string;
  source: "mise.lock" | "workflows" | "compose.yaml";
}
export interface Finding {
  id: string;
  tool: string;
  version: string;
  severity: string;
  summary: string;
  patched: string | null;
  url: string;
}
interface Ignore {
  id: string;
  reason: string;
  until: string;
}

/**
 * ツールと、その勧告が公開される GitHub のリポジトリ、勧告の中のパッケージの名前の分類。
 * 1 つの勧告に別のパッケージの範囲が混ざるので、名前で絞る。
 * - packages：固定している版と比べるパッケージ
 * - unrelated：関係ないと分かっているパッケージ（他の OS 向け、別のイメージ、版の番号が本体と違うライブラリ）
 * どちらにもない名前が勧告に出たら失敗させる。上流が名前を変えたときに、黙って見落とさないため
 */
export const TOOLS: Record<
  string,
  { repository: string; packages: string[]; unrelated: string[] }
> = {
  // mise は GitHub のリリースの単体の実行ファイルを入れるので、@pnpm/exe の勧告も対象
  // （GitHub のリリースの pnpm-linux-x64 は、npm の @pnpm/linux-x64 と同じもの）。
  // @pnpm/cafs は pnpm が中で使うライブラリで、版の番号が pnpm と違うので比べられない
  pnpm: {
    repository: "pnpm/pnpm",
    packages: ["pnpm", "@pnpm/exe", "@pnpm/linux-x64"],
    unrelated: [
      "@pnpm/cafs",
      "@pnpm/linux-arm64",
      "@pnpm/linuxstatic-arm64",
      "@pnpm/linuxstatic-x64",
      "@pnpm/macos-arm64",
      "@pnpm/macos-x64",
      "@pnpm/win-arm64",
      "@pnpm/win-x64",
    ],
  },
  // v2 からは Go のモジュールの名前に /v2 が付く
  betterleaks: {
    repository: "betterleaks/betterleaks",
    packages: [
      "betterleaks",
      "github.com/betterleaks/betterleaks",
      "github.com/betterleaks/betterleaks/v2",
    ],
    unrelated: [],
  },
  shellcheck: {
    repository: "koalaman/shellcheck",
    packages: ["shellcheck", "ShellCheck"],
    unrelated: [],
  },
  lychee: { repository: "lycheeverse/lychee", packages: ["lychee"], unrelated: [] },
  // jdx/mise は GitHub のリリースのバイナリ（CI はこれを入れる）。
  // mise-sigstore は mise が中で使うライブラリで、版の番号が mise と違うので比べられない
  mise: { repository: "jdx/mise", packages: ["mise", "jdx/mise"], unrelated: ["mise-sigstore"] },
  "gh-actions-lock": {
    repository: "github/gh-actions-lock",
    packages: ["gh-actions-lock", "github.com/github/gh-actions-lock"],
    unrelated: [],
  },
  // Floci の Maven のパッケージは、2.6.0 から io.floci:floci に名前が変わった（旧 io.github.hectorvent:floci）。
  // compose.yaml のイメージは -compat ではないので、-compat のイメージの勧告は対象外
  floci: {
    repository: "floci-io/floci",
    packages: ["floci/floci", "io.floci:floci", "io.github.hectorvent:floci"],
    unrelated: ["floci/floci (-compat container image)"],
  },
};

/** compose.yaml のイメージの名前と、TOOLS のツールの対応 */
const IMAGE_TOOLS: Record<string, string> = { "floci/floci": "floci" };

function numbers(version: string): number[] {
  return (version.replace(/^v/, "").split("-")[0] ?? "").split(".").map(Number);
}

function compare(a: string, b: string): number {
  const x = numbers(a);
  const y = numbers(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const CONSTRAINT = /(>=|<=|>|<|=)?\s*v?(\d+(?:\.\d+)*)/g;

/**
 * 版が勧告の影響範囲（`>= 1.0.0, < 2.0.0`、`<1.2 || >=2.0 <2.1` など）に入るか。
 * 読めない範囲は、見落とさないよう「入る」とする
 */
export function inRange(version: string, range: string): boolean {
  // コミットの SHA など、版の形でないものは比べられないので、見落とさないよう「入る」とする
  if (numbers(version).some(Number.isNaN)) return true;
  return range.split("||").some((alternative) => {
    const constraints = [...alternative.matchAll(CONSTRAINT)];
    if (constraints.length === 0) return true;
    return constraints.every(([, op = "=", bound = ""]) => {
      const d = compare(version, bound);
      switch (op) {
        case ">=":
          return d >= 0;
        case "<=":
          return d <= 0;
        case ">":
          return d > 0;
        case "<":
          return d < 0;
        default:
          return d === 0;
      }
    });
  });
}

const MISE_TOOL = /^\[\[tools\.("?)([^"\]]+)\1\]\]\s*\nversion = "([^"]+)"/gm;

/** リポジトリのファイルから、固定しているツールと版を集める */
export function pinnedTools(files: {
  miseLock: string;
  workflows: string[];
  compose: string;
}): Pinned[] {
  const pinned: Pinned[] = [];
  for (const [, , name = "", version = ""] of files.miseLock.matchAll(MISE_TOOL)) {
    // github:owner/name の形は、リポジトリの名前をツールの名前にする
    pinned.push({ tool: name.split("/").pop() ?? name, version, source: "mise.lock" });
  }

  const miseVersions = new Set<string>();
  const lockVersions = new Set<string>();
  for (const workflow of files.workflows) {
    for (const [, v = ""] of workflow.matchAll(/^\s*version: (\d{4}\.\d+\.\d+)\s*$/gm)) {
      miseVersions.add(v);
    }
    if (workflow.includes("github/gh-actions-lock")) {
      for (const [, v = ""] of workflow.matchAll(/^\s*VERSION: (v?\d+\.\d+\.\d+)\s*$/gm)) {
        lockVersions.add(v);
      }
    }
  }
  for (const version of [...miseVersions].toSorted(compare)) {
    pinned.push({ tool: "mise", version, source: "workflows" });
  }
  for (const version of [...lockVersions].toSorted(compare)) {
    pinned.push({ tool: "gh-actions-lock", version, source: "workflows" });
  }

  // 知らないイメージはイメージの名前のまま返し、TOOLS にないので失敗させる（黙って素通りさせない）
  for (const [, name = "", tag = ""] of files.compose.matchAll(
    /^\s*image:\s*["']?([^:@"'\s]+):([^@"'\s]+)/gm,
  )) {
    pinned.push({ tool: IMAGE_TOOLS[name] ?? name, version: tag, source: "compose.yaml" });
  }
  return pinned;
}

const advisoriesSchema = z.array(
  z.object({
    ghsa_id: z.string(),
    severity: z.string().nullable(),
    summary: z.string(),
    html_url: z.string(),
    withdrawn_at: z.string().nullable(),
    vulnerabilities: z
      .array(
        z.object({
          package: z.object({ name: z.string().nullable() }).nullable(),
          vulnerable_version_range: z.string().nullable(),
          patched_versions: z.string().nullable(),
        }),
      )
      .nullable(),
  }),
);

/**
 * 直った版の欄から見て、すでに直っているか。勧告によっては影響範囲に上限がなく（`>= 2025.9.13`）、
 * 直った版だけが別の欄に書かれている。1 つの版だけなら「その版以降」、範囲ならその範囲で判定する
 */
function isPatched(version: string, patched: string | null): boolean {
  if (patched === null || patched.trim() === "") return false;
  if (/^\s*v?\d+(?:\.\d+)*\s*$/.test(patched)) return compare(version, patched.trim()) >= 0;
  return [...patched.matchAll(CONSTRAINT)].length > 0 && inRange(version, patched);
}

/** リポジトリのセキュリティ勧告のうち、固定している版に影響するもの */
export function advisoryFindings(
  pinned: { tool: string; version: string; packages: string[]; unrelated: string[] },
  advisories: unknown,
): { findings: Finding[]; unknownPackages: string[] } {
  const findings: Finding[] = [];
  const unknown = new Set<string>();
  for (const advisory of advisoriesSchema.parse(advisories)) {
    if (advisory.withdrawn_at !== null) continue;
    const ours = (advisory.vulnerabilities ?? []).filter((v) => {
      const name = v.package?.name ?? "";
      // 名前のない範囲は、どのパッケージか分からないので、見落とさないよう対象にする
      if (name === "" || pinned.packages.includes(name)) return true;
      if (!pinned.unrelated.includes(name)) unknown.add(name);
      return false;
    });
    const hit = ours.find(
      (v) =>
        inRange(pinned.version, v.vulnerable_version_range ?? "") &&
        !isPatched(pinned.version, v.patched_versions),
    );
    if (hit === undefined) continue;
    findings.push({
      id: advisory.ghsa_id,
      tool: pinned.tool,
      version: pinned.version,
      severity: advisory.severity ?? "unknown",
      summary: advisory.summary,
      patched: hit.patched_versions,
      url: advisory.html_url,
    });
  }
  return { findings, unknownPackages: [...unknown].toSorted() };
}

const nodeIndexSchema = z.array(z.object({ version: z.string(), security: z.boolean() }));

/** 同じメジャーで、固定している版より新しい Node.js のセキュリティリリース（最新の 1 つ） */
export function nodeFindings(pinned: string, index: unknown): Finding[] {
  const major = numbers(pinned)[0];
  const latest = nodeIndexSchema
    .parse(index)
    .filter((r) => r.security && numbers(r.version)[0] === major && compare(r.version, pinned) > 0)
    .toSorted((a, b) => compare(b.version, a.version))[0];
  if (latest === undefined) return [];
  const version = latest.version.replace(/^v/, "");
  return [
    {
      id: `nodejs-${latest.version}`,
      tool: "node",
      version: pinned,
      severity: "security-release",
      summary: `Node.js のセキュリティリリース ${latest.version} がある`,
      patched: version,
      url: `https://nodejs.org/en/blog/release/${latest.version}`,
    },
  ];
}

/** 無視の一覧を当てる。期限を過ぎたものは効かせず、当たらないものは消し忘れとして返す */
export function applyIgnores(
  findings: Finding[],
  ignores: Ignore[],
  today: string,
): { findings: Finding[]; expired: Ignore[]; unused: Ignore[] } {
  const active = ignores.filter((i) => i.until >= today);
  return {
    findings: findings.filter((f) => !active.some((i) => i.id === f.id)),
    expired: ignores.filter((i) => i.until < today),
    unused: active.filter((i) => !findings.some((f) => f.id === i.id)),
  };
}

const ignoresSchema = z.array(
  z.object({
    id: z.string(),
    reason: z.string().min(1),
    until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
);

const alertsSchema = z.array(
  z.object({
    html_url: z.string(),
    dependency: z.object({ package: z.object({ ecosystem: z.string(), name: z.string() }) }),
    security_advisory: z.object({ ghsa_id: z.string(), severity: z.string(), summary: z.string() }),
    security_vulnerability: z.object({
      vulnerable_version_range: z.string(),
      first_patched_version: z.object({ identifier: z.string() }).nullable(),
    }),
  }),
);

const USES = /^\s*-?\s*uses:\s*["']?([\w.-]+\/[\w.-]+)[^@\s"']*@([^\s"'#]+)/gm;

/** ワークフローで使っている Action と版。サブディレクトリの Action は、リポジトリの名前にまとめる */
export function workflowActions(workflows: string[]): Map<string, Set<string>> {
  const actions = new Map<string, Set<string>>();
  for (const workflow of workflows) {
    for (const [, name = "", version = ""] of workflow.matchAll(USES)) {
      actions.set(name, (actions.get(name) ?? new Set()).add(version));
    }
  }
  return actions;
}

/** 開いている Dependabot のアラート。深刻度では絞らず、直さないものは無視の一覧に理由を残す（docs/decisions/0017） */
export function openAlertsUrl(repository: string): string {
  return `https://api.github.com/repos/${repository}/dependabot/alerts?state=open&per_page=100`;
}

/**
 * Dependabot のアラートのうち、検査する版の中身（lockfile とワークフロー）に、まだ影響する版が
 * 残っているもの。アラートの「開いている」は main の状態なので、範囲だけを使う。直す PR では版が
 * 上がっているので見つからない。中身で判定できないエコシステムは、見落とさないよう見つかったことにする
 */
export function alertFindings(
  alerts: unknown,
  contents: { npm: Map<string, Set<string>>; actions: Map<string, Set<string>> },
): Finding[] {
  const findings: Finding[] = [];
  for (const a of alertsSchema.parse(alerts)) {
    const { ecosystem, name } = a.dependency.package;
    const range = a.security_vulnerability.vulnerable_version_range;
    const patched = a.security_vulnerability.first_patched_version?.identifier ?? null;
    const known =
      ecosystem === "npm" ? contents.npm : ecosystem === "actions" ? contents.actions : undefined;
    const versions =
      known === undefined
        ? [range]
        : [...(known.get(name) ?? [])].filter((v) => inRange(v, range) && !isPatched(v, patched));
    for (const version of versions) {
      findings.push({
        id: a.security_advisory.ghsa_id,
        tool: name,
        version,
        severity: a.security_advisory.severity,
        summary: a.security_advisory.summary,
        patched,
        url: a.html_url,
      });
    }
  }
  return findings;
}

async function getJson(url: string, token: string | undefined): Promise<unknown> {
  const all: unknown[] = [];
  let next: string | null = url;
  while (next !== null) {
    // oxlint-disable-next-line no-await-in-loop -- ページは順に取る
    const response: Response = await fetch(next, {
      headers: {
        accept: "application/vnd.github+json",
        ...(token === undefined || !next.startsWith("https://api.github.com/")
          ? {}
          : { authorization: `Bearer ${token}` }),
      },
      signal: AbortSignal.timeout(30_000),
    });
    // 届かないときは、見落とさないよう失敗させる（docs/decisions/0007）
    if (!response.ok) throw new Error(`${next} の取得に失敗した: ${response.status}`);
    // oxlint-disable-next-line no-await-in-loop -- 同上
    const body: unknown = await response.json();
    if (!Array.isArray(body)) return body;
    all.push(...body);
    next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get("link") ?? "")?.[1] ?? null;
  }
  return all;
}

async function main(): Promise<void> {
  const root = path.join(import.meta.dirname, "..");
  const read = (file: string) => readFileSync(path.join(root, file), "utf8");
  const workflowsDir = path.join(root, ".github/workflows");
  const workflows = readdirSync(workflowsDir)
    .filter((f) => f.endsWith(".yml"))
    .map((f) => readFileSync(path.join(workflowsDir, f), "utf8"));
  const pinned = pinnedTools({
    miseLock: read("mise.lock"),
    workflows,
    compose: read("compose.yaml"),
  });
  const token = process.env["GH_TOKEN"];
  const repository = process.env["GITHUB_REPOSITORY"] ?? "iwafuchi/niteru-lab";

  const findings: Finding[] = [];
  const results = await Promise.all(
    pinned.map(async (p): Promise<{ findings: Finding[] }> => {
      if (p.tool === "node") {
        return {
          findings: nodeFindings(
            p.version,
            await getJson("https://nodejs.org/dist/index.json", token),
          ),
        };
      }
      const config = TOOLS[p.tool];
      if (config === undefined) {
        // 情報源の分からないツールは、黙って素通りさせない
        return {
          findings: [
            {
              id: `unknown-tool-${p.tool}`,
              tool: p.tool,
              version: p.version,
              severity: "unknown",
              summary: "勧告の情報源が分からない。scripts/security-watch.ts の TOOLS に足す",
              patched: null,
              url: "",
            },
          ],
        };
      }
      const result = advisoryFindings(
        { ...p, packages: config.packages, unrelated: config.unrelated },
        await getJson(
          `https://api.github.com/repos/${config.repository}/security-advisories?state=published&per_page=100`,
          token,
        ),
      );
      // 知らないパッケージ名は、上流が名前を変えた可能性がある。分類するまで失敗させる
      const unknownFindings = result.unknownPackages.map((name) => ({
        id: `unknown-package-${p.tool}-${name}`,
        tool: p.tool,
        version: p.version,
        severity: "unknown",
        summary: `勧告に知らないパッケージ名「${name}」がある。scripts/security-watch.ts の TOOLS の packages か unrelated に足す`,
        patched: null,
        url: `https://github.com/${config.repository}/security/advisories`,
      }));
      return { findings: [...result.findings, ...unknownFindings] };
    }),
  );
  for (const [i, r] of results.entries()) {
    const p = pinned[i];
    if (p !== undefined) console.log(`確かめた: ${p.tool} ${p.version}（${p.source}）`);
    findings.push(...r.findings);
  }

  // npm と GitHub Actions は Dependabot が検出する。知らせを確実に届けるため、開いているアラートをすべて
  // 含める。判定は検査する版の中身で行う（直す PR は通し、main ではアラートと同じ結果になる）
  findings.push(
    ...alertFindings(await getJson(openAlertsUrl(repository), token), {
      npm: lockPackages(read("pnpm-lock.yaml")),
      actions: workflowActions(workflows),
    }),
  );

  const ignores = ignoresSchema.parse(JSON.parse(read(".github/security-watch-ignore.json")));
  const result = applyIgnores(findings, ignores, new Date().toISOString().slice(0, 10));

  const lines = [
    "## 依存の脆弱性の確認（docs/decisions/0007）",
    "",
    ...result.findings.map(
      (f) =>
        `- **${f.tool} ${f.version}**：${f.id}（${f.severity}）${f.summary}。直った版：${f.patched ?? "なし"}。${f.url}`,
    ),
    ...result.expired.map((i) => `- 無視の期限が切れた：${i.id}（${i.until}、${i.reason}）`),
    ...result.unused.map((i) => `- （注意）当たらない無視がある：${i.id}。消し忘れなら消す`),
  ];
  const failed = result.findings.length > 0 || result.expired.length > 0;
  lines.push("", failed ? "**影響する脆弱性がある。更新する**" : "影響する脆弱性はない");
  console.log(lines.join("\n"));
  const summary = process.env["GITHUB_STEP_SUMMARY"];
  if (summary !== undefined) appendFileSync(summary, `${lines.join("\n")}\n`);
  if (failed) process.exitCode = 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
