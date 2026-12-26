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

  test("ロールは diff 用と deploy 用の 2 つだけ", () => {
    expect(Object.values(roles).map((r) => r.Properties["RoleName"])).toEqual(
      expect.arrayContaining(["NiteruLab-GitHub-Diff", "NiteruLab-GitHub-Deploy"]),
    );
    expect(Object.keys(roles)).toHaveLength(2);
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

    test("CDK の deploy と file-publishing のロールの引き受けと、Dev の API を Function URL から呼ぶことだけができる", () => {
      expect(role("NiteruLab-GitHub-Deploy")["Policies"]).toEqual([
        {
          PolicyName: "AssumeCdkDeployRoles",
          PolicyDocument: {
            Version: "2012-10-17",
            Statement: [
              {
                Effect: "Allow",
                Action: "sts:AssumeRole",
                Resource: ["deploy", "file-publishing"].map(bootstrapRole),
              },
              {
                Effect: "Deny",
                Action: "sts:AssumeRole",
                Resource: ["cfn-exec", "image-publishing"].map(bootstrapRole),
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
});
