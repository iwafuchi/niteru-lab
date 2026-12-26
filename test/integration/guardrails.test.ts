import { App, PermissionsBoundary } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";
import { GitHubOidcStack } from "../../infra/lib/github-oidc-stack";
import { NiteruLabStack } from "../../infra/lib/niteru-lab-stack";
import { stackFor } from "../../infra/lib/targets";

// 本物のアカウント ID をファイルに直接書くと betterleaks に検出されるため、実行時に組み立てる
const ACCOUNT = ["1234", "5678", "9012"].join("");
const REGION = "ap-northeast-1";
const env = { account: ACCOUNT, region: REGION };

const role = (name: string) => `arn:aws:iam::${ACCOUNT}:role/${name}`;
const policy = (name: string) => `arn:aws:iam::${ACCOUNT}:policy/${name}`;
const lambda = (name: string) => `arn:aws:lambda:${REGION}:${ACCOUNT}:function:${name}`;
const logGroup = (name: string) => `arn:aws:logs:${REGION}:${ACCOUNT}:log-group:${name}`;

const list = z.union([z.string(), z.array(z.string())]).transform((v) => [v].flat());
const policySchema = z.object({
  Properties: z.object({
    ManagedPolicyName: z.string(),
    PolicyDocument: z.object({
      Statement: z.array(
        // Deny や NotAction、StringEquals 以外の条件は、下の allows が扱えないので受け付けない
        z.strictObject({
          Sid: z.string().optional(),
          Effect: z.literal("Allow"),
          Action: list,
          Resource: list,
          Condition: z.strictObject({ StringEquals: z.record(z.string(), z.string()) }).optional(),
        }),
      ),
    }),
  }),
});
type Statement = z.infer<typeof policySchema>["Properties"]["PolicyDocument"]["Statement"][number];

/** テンプレートの Ref と Fn::Join を文字列にする */
function resolve(value: unknown, refs: Record<string, string>): unknown {
  if (Array.isArray(value)) return value.map((v) => resolve(v, refs));
  if (typeof value !== "object" || value === null) return value;
  const ref = z.strictObject({ Ref: z.string() }).safeParse(value);
  if (ref.success) return refs[ref.data.Ref] ?? value;
  const join = z
    .strictObject({ "Fn::Join": z.tuple([z.string(), z.array(z.unknown())]) })
    .safeParse(value);
  if (join.success) {
    const [separator, parts] = join.data["Fn::Join"];
    return parts.map((p) => resolve(p, refs)).join(separator);
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(v, refs)]));
}

function matches(pattern: string, value: string): boolean {
  const parts = pattern.split("*").map((p) => p.replaceAll(/[.+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${parts.join(".*")}$`).test(value);
}

/** IAM の評価のうち、ここで使う分（Allow と StringEquals）だけをまねる */
function allows(
  statements: Statement[],
  action: string,
  resource: string,
  context: Record<string, string> = {},
): boolean {
  return statements.some(
    (s) =>
      s.Action.some((a) => matches(a, action)) &&
      s.Resource.some((r) => matches(r, resource)) &&
      Object.entries(s.Condition?.StringEquals ?? {}).every(([k, v]) => context[k] === v),
  );
}

// 自動でデプロイするときの権限の上限（docs/decisions/0011）
describe("デプロイの権限の上限", () => {
  let execution: Statement[];
  let boundary: Statement[];
  let app: Template;

  beforeAll(() => {
    const policies = Template.fromStack(
      new GitHubOidcStack(new App(), "Guardrails", { env }),
    ).findResources("AWS::IAM::ManagedPolicy");
    const refs: Record<string, string> = { "AWS::Partition": "aws" };
    for (const [id, resource] of Object.entries(policies)) {
      refs[id] = policy(policySchema.parse(resolve(resource, refs)).Properties.ManagedPolicyName);
    }
    const statements = (name: string) => {
      const found = Object.values(policies)
        .map((p) => policySchema.parse(resolve(p, refs)).Properties)
        .find((p) => p.ManagedPolicyName === name);
      if (found === undefined) throw new Error(`ポリシー ${name} がない`);
      return found.PolicyDocument.Statement;
    };
    execution = statements("NiteruLab-CfnExecution");
    boundary = statements("NiteruLab-AppBoundary");

    const dev = stackFor("dev", { CDK_DEFAULT_ACCOUNT: ACCOUNT });
    app = Template.fromStack(
      new NiteruLabStack(new App(), dev.id, {
        env: dev.env,
        permissionsBoundary: PermissionsBoundary.fromName(dev.boundary ?? ""),
      }),
    );
  });

  describe("CloudFormation の実行ロール", () => {
    const withBoundary = { "iam:PermissionsBoundary": policy("NiteruLab-AppBoundary") };

    test.each([
      "iam:CreateRole",
      "iam:PutRolePolicy",
      "iam:DeleteRolePolicy",
      "iam:PutRolePermissionsBoundary",
    ])("%s は、権限の境界が付いたアプリのロールにだけできる", (action) => {
      const target = role("NiteruLab-Dev-ApiRole-x");
      expect(allows(execution, action, target, withBoundary)).toBe(true);
      expect(allows(execution, action, target)).toBe(false);
      expect(
        allows(execution, action, target, {
          "iam:PermissionsBoundary": policy("AdministratorAccess"),
        }),
      ).toBe(false);
    });

    test.each([
      ["GitHub Actions のロール", role("NiteruLab-GitHub-Deploy")],
      ["CDK の実行ロール", role(`cdk-hnb659fds-cfn-exec-role-${ACCOUNT}-${REGION}`)],
    ])("%s は変えられない", (_label, target) => {
      const context = { ...withBoundary, "iam:PassedToService": "lambda.amazonaws.com" };
      const allowed = [
        "iam:CreateRole",
        "iam:PutRolePolicy",
        "iam:AttachRolePolicy",
        "iam:UpdateAssumeRolePolicy",
        "iam:DeleteRole",
        "iam:PassRole",
      ].filter((action) => allows(execution, action, target, context));
      expect(allowed).toEqual([]);
    });

    test("権限の境界を外すことも、境界と実行ロールのポリシーを書き換えることもできない", () => {
      expect(
        allows(
          execution,
          "iam:DeleteRolePermissionsBoundary",
          role("NiteruLab-Dev-ApiRole-x"),
          withBoundary,
        ),
      ).toBe(false);
      for (const name of ["NiteruLab-AppBoundary", "NiteruLab-CfnExecution"]) {
        for (const action of ["CreatePolicyVersion", "SetDefaultPolicyVersion", "DeletePolicy"]) {
          expect(allows(execution, `iam:${action}`, policy(name), withBoundary)).toBe(false);
        }
      }
    });

    test("関数を、IAM 認証なしで呼べる状態にできない", () => {
      const target = lambda("NiteruLab-Dev-ApiFunction-x");
      for (const action of ["lambda:CreateFunctionUrlConfig", "lambda:UpdateFunctionUrlConfig"]) {
        expect(allows(execution, action, target, { "lambda:FunctionUrlAuthType": "AWS_IAM" })).toBe(
          true,
        );
        expect(allows(execution, action, target, { "lambda:FunctionUrlAuthType": "NONE" })).toBe(
          false,
        );
      }
      expect(allows(execution, "lambda:AddPermission", target)).toBe(false);
    });

    test("アプリのロールは、Lambda にだけ渡せる", () => {
      const target = role("NiteruLab-Dev-ApiRole-x");
      const pass = (service: string) =>
        allows(execution, "iam:PassRole", target, { "iam:PassedToService": service });
      expect(pass("lambda.amazonaws.com")).toBe(true);
      expect(pass("ec2.amazonaws.com")).toBe(false);
    });

    test("ほかのスタックの関数とロググループは変えられない", () => {
      for (const [prefix, expected] of [
        ["NiteruLab-Dev-", true],
        ["Other-", false],
      ] as const) {
        expect(allows(execution, "lambda:UpdateFunctionCode", lambda(`${prefix}f`))).toBe(expected);
        expect(allows(execution, "logs:DeleteLogGroup", logGroup(`${prefix}l`))).toBe(expected);
      }
    });

    // 新しい種類を足すと、実行ロールの権限が足りずにデプロイが失敗する。
    // infra/lib/guardrails.ts に権限を足し、管理者が先にデプロイしてから、この一覧に加える
    test("アプリのスタックは、実行ロールに権限がある種類のリソースだけを使う", () => {
      const types = Object.values(
        z.record(z.string(), z.looseObject({ Type: z.string() })).parse(app.toJSON()["Resources"]),
      ).map((r) => r.Type);
      expect([...new Set(types)].toSorted()).toEqual([
        "AWS::IAM::Policy",
        "AWS::IAM::Role",
        "AWS::Lambda::Function",
        "AWS::Lambda::Url",
        "AWS::Logs::LogGroup",
      ]);
    });
  });

  describe("アプリのロール", () => {
    test("Dev では、すべてのロールに権限の境界が付く", () => {
      const roles = Object.values(app.findResources("AWS::IAM::Role"));
      expect(roles.length).toBeGreaterThan(0);
      for (const found of roles) {
        const { Properties } = z
          .object({ Properties: z.object({ PermissionsBoundary: z.unknown() }) })
          .parse(resolve(found, { "AWS::Partition": "aws" }));
        expect(Properties.PermissionsBoundary).toBe(policy("NiteruLab-AppBoundary"));
      }
    });

    test("境界の中でできるのは、アプリのロググループへの書き込みだけ", () => {
      const stream = `${logGroup("NiteruLab-Dev-ApiLogGroup-x")}:log-stream:s`;
      expect(boundary.flatMap((s) => s.Action)).toEqual([
        "logs:CreateLogStream",
        "logs:PutLogEvents",
      ]);
      expect(allows(boundary, "logs:PutLogEvents", stream)).toBe(true);
      expect(allows(boundary, "logs:PutLogEvents", logGroup("Other:log-stream:s"))).toBe(false);
    });
  });

  test("ガードレールのスタックは、CDK の deploy と実行のロールを使わず、差分は lookup のロールで見る", () => {
    const cdkApp = new App();
    const stack = new GitHubOidcStack(cdkApp, "Guardrails", { env });
    const artifact = cdkApp.synth().getStackArtifact(stack.artifactId);
    expect(artifact.assumeRoleArn).toBeUndefined();
    expect(artifact.cloudFormationExecutionRoleArn).toBeUndefined();
    expect(artifact.lookupRole?.arn).toContain("cdk-hnb659fds-lookup-role-");
  });

  // GitHub Actions も書き込めるバケットから読むと、差し替えられたテンプレートを管理者の権限で適用しうる
  test("ガードレールのスタックは、テンプレートを S3 から読ませず、CloudFormation に直接送る", () => {
    const cdkApp = new App();
    const stack = new GitHubOidcStack(cdkApp, "Guardrails", { env });
    const artifact = cdkApp.synth().getStackArtifact(stack.artifactId);
    expect(artifact.stackTemplateAssetObjectUrl).toBeUndefined();
    // 50 KiB を超えると、CDK の CLI は URL がなくても同じバケットに置いて読ませる
    expect(JSON.stringify(artifact.template, null, 2).length).toBeLessThan(50 * 1024);
  });
});
