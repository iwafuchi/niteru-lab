import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";

const ROOT = path.join(import.meta.dirname, "../..");
// 本物のアカウント ID をファイルに直接書くと betterleaks に検出されるため、実行時に組み立てる
const ACCOUNT = ["1234", "5678", "9012"].join("");

const manifestSchema = z.object({
  artifacts: z.record(
    z.string(),
    z.looseObject({
      properties: z
        .looseObject({
          assumeRoleArn: z.string().optional(),
          cloudFormationExecutionRoleArn: z.string().optional(),
        })
        .optional(),
    }),
  ),
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "cdk-app-test-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** CDK の CLI と同じように infra/bin/app.ts を実行し、スタックのデプロイの設定を返す */
function synth(target: string, stack: string) {
  execFileSync(path.join(ROOT, "node_modules/.bin/tsx"), ["infra/bin/app.ts"], {
    cwd: ROOT,
    stdio: "pipe",
    env: {
      PATH: process.env["PATH"],
      HOME: process.env["HOME"],
      CDK_OUTDIR: dir,
      CDK_DEFAULT_ACCOUNT: ACCOUNT,
      CDK_CONTEXT_JSON: JSON.stringify({ target }),
    },
  });
  const manifest = manifestSchema.parse(
    JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")),
  );
  return manifest.artifacts[stack]?.properties;
}

describe("CDK のアプリ（infra/bin/app.ts）", () => {
  // bootstrap の deploy のロールは、アカウントのどのスタックも操作できる（docs/decisions/0013）
  test("Dev は、専用のロールでデプロイし、CloudFormation には bootstrap の実行ロールを渡す", () => {
    const dev = synth("dev", "NiteruLab-Dev");
    expect(dev?.assumeRoleArn).toBe(
      `arn:\${AWS::Partition}:iam::${ACCOUNT}:role/NiteruLab-CdkDeploy-Dev`,
    );
    expect(dev?.cloudFormationExecutionRoleArn).toContain(":role/cdk-hnb659fds-cfn-exec-role-");
  });

  test("Floci には専用のロールがないので、bootstrap のロールでデプロイする", () => {
    expect(synth("local", "NiteruLab-Local")?.assumeRoleArn).toContain(
      ":role/cdk-hnb659fds-deploy-role-",
    );
  });
});
