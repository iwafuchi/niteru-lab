// Dependabot の PR を自動でマージしてよいかを判定する（docs/decisions/0006）。
// ワークフローは、PR の依存に判定を変えられないよう、main のこのファイルを main の依存で動かす。
// PR のファイルは、マージ用のコミットからデータとして読むだけにする。
// Dependabot auto-merge は判定の結果（eligible）を使い、CI の Commit messages（必須のチェック）は
// --guard を付けて、条件を満たさない版に予約が残っていたら失敗させる。
// 判定は純粋な関数にして unit テストで守り、git と GitHub の API から値を集める部分は main に置く
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { lockPackages } from "./pnpm-lock";

export type UpdateType = "major" | "minor" | "patch" | "unknown";
interface Change {
  name: string;
  from: string;
  to: string;
}
interface Changes {
  updated: Change[];
  added: string[];
  removed: string[];
}
interface Commit {
  author: string | null;
  verified: boolean;
  parents: number;
}

const DEPENDABOT = "dependabot[bot]";
/** 自動マージの対象にする、依存のファイル */
const DEPENDENCY_FILES = new Set(["package.json", "pnpm-lock.yaml", "compose.yaml"]);
const VERSION = /^[\^~=]?v?(\d+)\.(\d+)\.(\d+)$/;

/** 版の変化の種類。プレリリース、版が下がる、同じ版、版の形でないものは unknown */
export function updateType(from: string, to: string): UpdateType {
  const a = VERSION.exec(from)?.slice(1).map(Number);
  const b = VERSION.exec(to)?.slice(1).map(Number);
  if (a === undefined || b === undefined) return "unknown";
  const [aMajor = 0, aMinor = 0, aPatch = 0] = a;
  const [bMajor = 0, bMinor = 0, bPatch = 0] = b;
  if (bMajor !== aMajor) return bMajor > aMajor ? "major" : "unknown";
  if (bMinor !== aMinor) return bMinor > aMinor ? "minor" : "unknown";
  return bPatch > aPatch ? "patch" : "unknown";
}

function diff(base: Map<string, string>, head: Map<string, string>): Changes {
  const names = [...new Set([...base.keys(), ...head.keys()])].toSorted();
  const changes: Changes = { updated: [], added: [], removed: [] };
  for (const name of names) {
    const from = base.get(name);
    const to = head.get(name);
    if (from === undefined) changes.added.push(name);
    else if (to === undefined) changes.removed.push(name);
    else if (from !== to) changes.updated.push({ name, from, to });
  }
  return changes;
}

const versions = z.record(z.string(), z.string()).optional();
const packageJsonSchema = z.object({
  dependencies: versions,
  devDependencies: versions,
  optionalDependencies: versions,
  pnpm: z.object({ overrides: versions }).optional(),
});

function directDependencies(packageJson: unknown): Map<string, string> {
  const pkg = packageJsonSchema.parse(packageJson);
  return new Map(
    [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.pnpm?.overrides].flatMap(
      (group) => Object.entries(group ?? {}),
    ),
  );
}

/** package.json の直接の依存（overrides を含む）の変化 */
export function dependencyChanges(basePackageJson: unknown, headPackageJson: unknown): Changes {
  return diff(directDependencies(basePackageJson), directDependencies(headPackageJson));
}

const COMPOSE_IMAGE = /^\s*image:\s*["']?([^"'\s#]+)/gm;

function images(compose: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const [, image] of compose.matchAll(COMPOSE_IMAGE)) {
    if (image === undefined) continue;
    const reference = image.split("@")[0] ?? image;
    const colon = reference.lastIndexOf(":");
    // タグがなければ空。digest だけの変化は、タグが同じ（unknown）として扱われる
    const [name, tag] =
      colon > reference.lastIndexOf("/")
        ? [reference.slice(0, colon), reference.slice(colon + 1)]
        : [reference, ""];
    result.set(name, `${tag}@${image.split("@")[1] ?? ""}`);
  }
  return result;
}

/** images() が返す「タグ@digest」からタグを取り出す */
function tagOf(value: string): string {
  return value.split("@")[0] ?? "";
}

/** compose.yaml のイメージの変化。版はタグで表し、digest だけが変わったときもタグが同じ更新として返す */
export function imageChanges(baseCompose: string, headCompose: string): Changes {
  const changes = diff(images(baseCompose), images(headCompose));
  return {
    ...changes,
    updated: changes.updated.map((c) => ({ name: c.name, from: tagOf(c.from), to: tagOf(c.to) })),
  };
}

/** pnpm-lock.yaml のすべての文書の packages にあるパッケージの名前 */
export function lockPackageNames(lock: string): Set<string> {
  return new Set(lockPackages(lock).keys());
}

/** 自動マージを止める理由。空なら自動マージしてよい */
export function findAutoMergeBlockers(input: {
  author: string;
  commits: Commit[];
  files: string[];
  dependencies: Changes;
  images: Changes;
  newPackages: string[];
}): string[] {
  const blockers: string[] = [];
  if (input.author !== DEPENDABOT)
    blockers.push(`PR の作者が ${DEPENDABOT} でない: ${input.author}`);

  // 「Update branch」で入るマージコミットは、main を取り込むだけなので作者を問わない
  const own = input.commits.filter((c) => c.parents === 1);
  if (own.length === 0) blockers.push("Dependabot のコミットがない");
  if (own.some((c) => c.author !== DEPENDABOT || !c.verified)) {
    blockers.push("Dependabot の署名済みのコミットでないものがある");
  }

  const others = input.files.filter((f) => !DEPENDENCY_FILES.has(f));
  if (others.length > 0) blockers.push(`依存のファイル以外が変わった: ${others.join(", ")}`);

  const updates = [...input.dependencies.updated, ...input.images.updated];
  if (updates.length === 0) blockers.push("依存の更新が見つからない");
  const notAllowed = updates
    .map((u) => ({ name: u.name, from: u.from, to: u.to, type: updateType(u.from, u.to) }))
    .filter((u) => u.type !== "minor" && u.type !== "patch");
  if (notAllowed.length > 0) {
    blockers.push(
      `マイナー・パッチ以外の更新がある: ${notAllowed.map((u) => `${u.name} ${u.from} → ${u.to}（${u.type}）`).join(", ")}`,
    );
  }

  const depsAddedOrRemoved = [...input.dependencies.added, ...input.dependencies.removed];
  if (depsAddedOrRemoved.length > 0) {
    blockers.push(`直接の依存が増えた、またはなくなった: ${depsAddedOrRemoved.join(", ")}`);
  }
  const imagesAddedOrRemoved = [...input.images.added, ...input.images.removed];
  if (imagesAddedOrRemoved.length > 0) {
    blockers.push(`イメージが増えた、またはなくなった: ${imagesAddedOrRemoved.join(", ")}`);
  }
  if (input.newPackages.length > 0) {
    blockers.push(`lockfile に新しいパッケージが増えた: ${input.newPackages.join(", ")}`);
  }
  return blockers;
}

const pullRequestSchema = z.object({ auto_merge: z.looseObject({}).nullable() });

/** 自動マージが予約されているか。API の応答に予約の欄がなければ、予約なしとみなさず例外にする */
export function hasAutoMergeReservation(pullRequest: unknown): boolean {
  return pullRequestSchema.parse(pullRequest).auto_merge !== null;
}

function run(command: string, args: string[]): string {
  return execFileSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

/** マージ用のコミットの 1 つ目の親（main）と、マージ用のコミットでのファイルの中身。なければ空 */
function show(revision: "HEAD^1" | "HEAD", file: string): string {
  try {
    return run("git", ["show", `${revision}:${file}`]);
  } catch {
    return "";
  }
}

const commitsSchema = z.array(
  z.object({
    author: z.object({ login: z.string() }).nullable(),
    parents: z.array(z.unknown()),
    commit: z.object({ verification: z.object({ verified: z.boolean() }) }),
  }),
);

function main(): void {
  const repository = z.string().parse(process.env["GITHUB_REPOSITORY"]);
  const pr = z.string().regex(/^\d+$/).parse(process.env["PR_NUMBER"]);
  const author = z.string().parse(process.env["PR_AUTHOR"]);

  // 予約がなければ、条件を満たさない PR も人がマージできるように、判定せずに通す
  const guard = process.argv.includes("--guard");
  if (
    guard &&
    !hasAutoMergeReservation(JSON.parse(run("gh", ["api", `repos/${repository}/pulls/${pr}`])))
  ) {
    console.log("自動マージは予約されていない");
    return;
  }

  // 署名が GitHub に検証されたコミットだけを、作者の名前で信用する（git の作者のメールは偽装できる）
  // Dependabot の PR のコミットは数件。1 回で取りきれない数なら、取りこぼしを避けるため止める
  const raw = commitsSchema.parse(
    JSON.parse(run("gh", ["api", `repos/${repository}/pulls/${pr}/commits?per_page=100`])),
  );
  if (raw.length >= 100) throw new Error(`コミットが多すぎる（${raw.length} 件）。人が確認する`);
  const commits = raw.map((c) => ({
    author: c.author?.login ?? null,
    verified: c.commit.verification.verified,
    parents: c.parents.length,
  }));

  const files = run("git", ["diff", "--name-only", "HEAD^1", "HEAD"]).split("\n").filter(Boolean);
  const before = lockPackageNames(show("HEAD^1", "pnpm-lock.yaml"));
  const newPackages = [...lockPackageNames(show("HEAD", "pnpm-lock.yaml"))].filter(
    (n) => !before.has(n),
  );

  const blockers = findAutoMergeBlockers({
    author,
    commits,
    files,
    dependencies: dependencyChanges(
      JSON.parse(show("HEAD^1", "package.json")),
      JSON.parse(show("HEAD", "package.json")),
    ),
    images: imageChanges(show("HEAD^1", "compose.yaml"), show("HEAD", "compose.yaml")),
    newPackages,
  });

  if (blockers.length > 0) {
    console.log(["自動マージしない（人が確認する）:", ...blockers.map((b) => `- ${b}`)].join("\n"));
  } else {
    console.log("自動マージの条件を満たしている");
  }
  if (guard && blockers.length > 0) {
    console.log(
      "::error::条件を満たさない版に自動マージの予約が残っている。予約を取り消してから、このジョブをやり直す",
    );
    process.exitCode = 1;
  }
  const output = process.env["GITHUB_OUTPUT"];
  if (output !== undefined) appendFileSync(output, `eligible=${blockers.length === 0}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
