// pnpm-lock.yaml を読む。自動マージの判定（scripts/dependabot-auto-merge.ts）と、
// 脆弱性の確認（scripts/security-watch.ts）で使う

const LOCK_PACKAGE = /^ {2}'?(@?[^@\s']+)@([^(:'\s]+)/;

/**
 * すべての文書の packages にあるパッケージの名前と版。pnpm-lock.yaml には pnpm 本体の文書と
 * 依存の文書の 2 つがある。snapshots は同じパッケージを依存先ごとに並べたものなので使わない
 */
export function lockPackages(lock: string): Map<string, Set<string>> {
  const packages = new Map<string, Set<string>>();
  let inPackages = false;
  for (const line of lock.split("\n")) {
    if (/^\S/.test(line)) {
      inPackages = line === "packages:";
      continue;
    }
    if (!inPackages) continue;
    const [, name, version] = LOCK_PACKAGE.exec(line) ?? [];
    if (name === undefined || version === undefined) continue;
    packages.set(name, (packages.get(name) ?? new Set()).add(version));
  }
  return packages;
}
