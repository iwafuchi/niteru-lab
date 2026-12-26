import { App } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";
import { GitHubOidcStack } from "../../infra/lib/github-oidc-stack";

// 本物のアカウント ID をファイルに直接書くと betterleaks に検出されるため、実行時に組み立てる
const ACCOUNT = ["1234", "5678", "9012"].join("");
const REGION = "ap-northeast-1";
const ISSUER = "token.actions.githubusercontent.com";

/** CDK の bootstrap が作るロールの ARN（既定の qualifier） */
function bootstrapRole(name: string) {
  return {
    "Fn::Join": [
      "",
      [
        "arn:",
        { Ref: "AWS::Partition" },
        `:iam::${ACCOUNT}:role/cdk-hnb659fds-${name}-role-${ACCOUNT}-${REGION}`,
      ],
    ],
  };
}

/** パーティション以外は決まっている ARN（IAM と S3 はリージョンなし、S3 はアカウントもなし） */
function arn(service: "iam" | "cloudformation" | "ssm" | "s3", resource: string) {
  const place = { iam: `:${ACCOUNT}`, s3: ":" }[service as string] ?? `${REGION}:${ACCOUNT}`;
  return {
    "Fn::Join": ["", ["arn:", { Ref: "AWS::Partition" }, `:${service}:${place}:${resource}`]],
  };
}

/** Dev のスタックが作る関数の ARN */
const devFunctions = {
  "Fn::Join": [
    "",
    ["arn:", { Ref: "AWS::Partition" }, `:lambda:${REGION}:${ACCOUNT}:function:NiteruLab-Dev-*`],
  ],
};

function trust(providerId: string, sub: string) {
  return {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Action: "sts:AssumeRoleWithWebIdentity",
        // このスタックの OIDC のプロバイダー（Ref は ARN を返す）
        Principal: { Federated: { Ref: providerId } },
        Condition: {
          StringEquals: {
            [`${ISSUER}:aud`]: "sts.amazonaws.com",
            [`${ISSUER}:sub`]: `repo:iwafuchi@104614006/niteru-lab@1451222670:${sub}`,
          },
        },
      },
    ],
  };
}

// GitHub Actions が OIDC で引き受けるロール。権限と、引き受けられる条件をここで守る
// （docs/decisions/0005）
describe("GitHubOidcStack", () => {
  let template: Template;
  let roles: Record<string, { Properties: Record<string, unknown> }>;
  let providerId: string;

  beforeAll(() => {
    const app = new App();
    const stack = new GitHubOidcStack(app, "Test", { env: { account: ACCOUNT, region: REGION } });
    template = Template.fromStack(stack);
    const resources = z.record(
      z.string(),
      z.object({ Properties: z.record(z.string(), z.unknown()) }),
    );
    roles = resources.parse(template.findResources("AWS::IAM::Role"));
    const [id] = Object.keys(template.findResources("AWS::IAM::OIDCProvider"));
    if (id === undefined) throw new Error("OIDC のプロバイダーがない");
    providerId = id;
  });

  function role(name: string) {
    const found = Object.values(roles).find((r) => r.Properties["RoleName"] === name);
    if (found === undefined) throw new Error(`ロール ${name} がない`);
    return found.Properties;
  }

  test("GitHub の OIDC のプロバイダーを、STS 向けのトークンだけを受け付けるように作る", () => {
    template.resourceCountIs("AWS::IAM::OIDCProvider", 1);
    template.hasResourceProperties("AWS::IAM::OIDCProvider", {
      Url: `https://${ISSUER}`,
      ClientIdList: ["sts.amazonaws.com"],
    });
  });

  test("Lambda を使うカスタムリソースを作らない（ネイティブの OIDC のプロバイダーを使う）", () => {
    template.resourceCountIs("AWS::Lambda::Function", 0);
    expect(template.findResources("Custom::AWSCDKOpenIdConnectProvider")).toEqual({});
  });

  test("ロールは、GitHub が引き受ける diff 用と deploy 用、CDK が引き受ける Dev のデプロイ用の 3 つだけ", () => {
    expect(
      Object.values(roles)
        .map((r) => String(r.Properties["RoleName"]))
        .toSorted(),
    ).toEqual(["NiteruLab-CdkDeploy-Dev", "NiteruLab-GitHub-Deploy", "NiteruLab-GitHub-Diff"]);
  });

  test("消し忘れや誤操作で消えないよう、スタックに削除保護を付ける", () => {
    const app = new App();
    const stack = new GitHubOidcStack(app, "Protected", {
      env: { account: ACCOUNT, region: REGION },
    });
    expect(stack.terminationProtection).toBe(true);
  });

  describe("diff 用のロール", () => {
    test("このリポジトリの PR だけが引き受けられる", () => {
      expect(role("NiteruLab-GitHub-Diff")["AssumeRolePolicyDocument"]).toEqual(
        trust(providerId, "pull_request"),
      );
    });

    test("CDK の lookup のロールだけを引き受けられ、deploy 系のロールは明示的に拒否する", () => {
      expect(role("NiteruLab-GitHub-Diff")["Policies"]).toEqual([
        {
          PolicyName: "AssumeCdkLookupRoleOnly",
          PolicyDocument: {
            Version: "2012-10-17",
            Statement: [
              { Effect: "Allow", Action: "sts:AssumeRole", Resource: bootstrapRole("lookup") },
              {
                Effect: "Deny",
                Action: "sts:AssumeRole",
                Resource: ["deploy", "cfn-exec", "file-publishing", "image-publishing"].map(
                  bootstrapRole,
                ),
              },
            ],
          },
        },
      ]);
    });

    test("ほかの権限（管理ポリシー）を持たず、セッションは 1 時間", () => {
      expect(role("NiteruLab-GitHub-Diff")["ManagedPolicyArns"]).toBeUndefined();
      expect(role("NiteruLab-GitHub-Diff")["MaxSessionDuration"]).toBe(3600);
    });
  });

  describe("deploy 用のロール", () => {
    test("このリポジトリの Environment dev だけが引き受けられる", () => {
      expect(role("NiteruLab-GitHub-Deploy")["AssumeRolePolicyDocument"]).toEqual(
        trust(providerId, "environment:dev"),
      );
    });

    // bootstrap の deploy のロールは、アカウントのどのスタックも操作できるので、使わせない
    test("Dev 専用のデプロイのロールと file-publishing のロールの引き受けと、Dev の API を Function URL から呼ぶことだけができる", () => {
      expect(role("NiteruLab-GitHub-Deploy")["Policies"]).toEqual([
        {
          PolicyName: "AssumeCdkDeployRoles",
          PolicyDocument: {
            Version: "2012-10-17",
            Statement: [
              {
                Effect: "Allow",
                Action: "sts:AssumeRole",
                Resource: [
                  arn("iam", "role/NiteruLab-CdkDeploy-Dev"),
                  bootstrapRole("file-publishing"),
                ],
              },
              {
                Effect: "Deny",
                Action: "sts:AssumeRole",
                Resource: ["deploy", "cfn-exec", "image-publishing"].map(bootstrapRole),
              },
            ],
          },
        },
        {
          PolicyName: "InvokeDevApi",
          PolicyDocument: {
            Version: "2012-10-17",
            Statement: [
              {
                Effect: "Allow",
                Action: "lambda:InvokeFunctionUrl",
                Resource: devFunctions,
                Condition: { StringEquals: { "lambda:FunctionUrlAuthType": "AWS_IAM" } },
              },
              {
                Effect: "Allow",
                Action: "lambda:InvokeFunction",
                Resource: devFunctions,
                Condition: { Bool: { "lambda:InvokedViaFunctionUrl": "true" } },
              },
            ],
          },
        },
      ]);
    });

    test("ほかの権限（管理ポリシー）を持たず、セッションは 1 時間", () => {
      expect(role("NiteruLab-GitHub-Deploy")["ManagedPolicyArns"]).toBeUndefined();
      expect(role("NiteruLab-GitHub-Deploy")["MaxSessionDuration"]).toBe(3600);
    });
  });

  // CDK が、変更セットを作って実行するために引き受ける（docs/decisions/0013）
  describe("Dev のデプロイ専用のロール", () => {
    test("deploy 用のロールだけが引き受けられる", () => {
      const [deployRoleId] =
        Object.entries(roles).find(
          ([, r]) => r.Properties["RoleName"] === "NiteruLab-GitHub-Deploy",
        ) ?? [];
      expect(role("NiteruLab-CdkDeploy-Dev")["AssumeRolePolicyDocument"]).toEqual({
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Action: "sts:AssumeRole",
            Principal: { AWS: { "Fn::GetAtt": [deployRoleId, "Arn"] } },
          },
        ],
      });
    });

    test("NiteruLab-Dev のスタックの更新だけができ、ほかのスタックの更新も、スタックの削除もできない", () => {
      expect(role("NiteruLab-CdkDeploy-Dev")["Policies"]).toEqual([
        {
          PolicyName: "DeployDevStack",
          PolicyDocument: {
            Version: "2012-10-17",
            Statement: [
              {
                Sid: "UpdateDevStack",
                Effect: "Allow",
                Action: [
                  "cloudformation:CreateChangeSet",
                  "cloudformation:DeleteChangeSet",
                  "cloudformation:DescribeChangeSet",
                  "cloudformation:DescribeStackEvents",
                  "cloudformation:DescribeStackResources",
                  "cloudformation:DescribeStacks",
                  "cloudformation:ExecuteChangeSet",
                  "cloudformation:GetTemplate",
                  "cloudformation:ListStackResources",
                ],
                Resource: arn("cloudformation", "stack/NiteruLab-Dev/*"),
              },
              {
                Sid: "ReadBootstrapStack",
                Effect: "Allow",
                Action: "cloudformation:DescribeStacks",
                Resource: arn("cloudformation", "stack/CDKToolkit/*"),
              },
              {
                Sid: "PassExecutionRole",
                Effect: "Allow",
                Action: "iam:PassRole",
                Resource: bootstrapRole("cfn-exec"),
                Condition: {
                  StringEquals: { "iam:PassedToService": "cloudformation.amazonaws.com" },
                },
              },
              {
                Sid: "ReadTemplate",
                Effect: "Allow",
                Action: "s3:GetObject",
                Resource: arn("s3", `cdk-hnb659fds-assets-${ACCOUNT}-${REGION}/*`),
              },
              {
                Sid: "ReadBootstrapVersion",
                Effect: "Allow",
                Action: ["ssm:GetParameter", "ssm:GetParameters"],
                Resource: arn("ssm", "parameter/cdk-bootstrap/hnb659fds/version"),
              },
            ],
          },
        },
      ]);
    });

    // 実行ロールは NiteruLab-Dev- で始まるロールを変えられるので、その名前にすると、CI が自分の権限を広げられる
    test("名前が、CloudFormation の実行ロールが変えられる範囲（NiteruLab-Dev-）に入らない", () => {
      const names = Object.values(roles).map((r) => r.Properties["RoleName"]);
      expect(names.filter((n) => String(n).startsWith("NiteruLab-Dev-"))).toEqual([]);
    });

    test("ほかの権限（管理ポリシー）を持たず、セッションは 1 時間", () => {
      expect(role("NiteruLab-CdkDeploy-Dev")["ManagedPolicyArns"]).toBeUndefined();
      expect(role("NiteruLab-CdkDeploy-Dev")["MaxSessionDuration"]).toBe(3600);
    });
  });
});
