import { Duration, Stack, type StackProps, Validations } from "aws-cdk-lib";
import {
  Effect,
  OidcProviderNative,
  PolicyDocument,
  PolicyStatement,
  Role,
  WebIdentityPrincipal,
} from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";
import {
  APP_DEPLOY_ROLE,
  APP_STACK,
  CallerCredentialsSynthesizer,
  QUALIFIER,
  addDeployGuardrails,
} from "./guardrails";

/**
 * OIDC のトークンの sub に入る、所有者とリポジトリの名前と ID（公開の情報）。2026-07-15 より後に作られた
 * リポジトリは、名前だけの形式ではなく、付け替えられない ID が入るこの形式になる。
 * 値は gh api repos/iwafuchi/niteru-lab/actions/oidc/customization/sub の sub_claim_prefix で確かめられる
 */
const REPOSITORY = "iwafuchi@104614006/niteru-lab@1451222670";
const ISSUER = "token.actions.githubusercontent.com";

/**
 * GitHub Actions が OIDC で引き受けるロール（docs/decisions/0005、0013）と、デプロイの権限の上限（0011）。
 * 自分の権限を変えられないよう、管理者が pnpm cdk:aws で手元からだけデプロイする
 */
export class GitHubOidcStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    // ガードレールのスタックなので、誤って消さないようにする
    super(scope, id, {
      ...props,
      terminationProtection: true,
      synthesizer: new CallerCredentialsSynthesizer(),
    });
    addDeployGuardrails(this);

    // ネイティブの AWS::IAM::OIDCProvider を使う（OpenIdConnectProvider は Lambda のカスタムリソースになる）
    const provider = new OidcProviderNative(this, "GitHubOidcProvider", {
      url: `https://${ISSUER}`,
      clientIds: ["sts.amazonaws.com"],
    });

    /** このリポジトリの、特定の場面（PR、Environment）のトークンだけを受け付ける */
    const github = (subject: string) =>
      new WebIdentityPrincipal(provider.oidcProviderArn, {
        StringEquals: {
          [`${ISSUER}:aud`]: "sts.amazonaws.com",
          [`${ISSUER}:sub`]: `repo:${REPOSITORY}:${subject}`,
        },
      });
    const bootstrapRoles = (...names: string[]) =>
      names.map(
        (name) =>
          `arn:${this.partition}:iam::${this.account}:role/cdk-${QUALIFIER}-${name}-role-${this.account}-${this.region}`,
      );
    const assumeOnly = (allowed: string[], denied: string[]) =>
      new PolicyDocument({
        statements: [
          new PolicyStatement({ actions: ["sts:AssumeRole"], resources: allowed }),
          new PolicyStatement({
            effect: Effect.DENY,
            actions: ["sts:AssumeRole"],
            resources: bootstrapRoles(...denied),
          }),
        ],
      });

    // PR の diff 用。読み取り専用の lookup のロールだけを引き受けられる
    new Role(this, "DiffRole", {
      roleName: "NiteruLab-GitHub-Diff",
      assumedBy: github("pull_request"),
      maxSessionDuration: Duration.hours(1),
      inlinePolicies: {
        AssumeCdkLookupRoleOnly: assumeOnly(bootstrapRoles("lookup"), [
          "deploy",
          "cfn-exec",
          "file-publishing",
          "image-publishing",
        ]),
      },
    });

    const devFunctions = `arn:${this.partition}:lambda:${this.region}:${this.account}:function:${APP_STACK}-*`;
    // Dev へのデプロイ用。Environment dev に限る。main ブランチだけという制限は GitHub の Environment の
    // 設定にしかないため、このスタックをデプロイする前に、Environment dev を main だけに制限しておく
    const deployRole = new Role(this, "DeployRole", {
      roleName: "NiteruLab-GitHub-Deploy",
      assumedBy: github("environment:dev"),
      maxSessionDuration: Duration.hours(1),
      inlinePolicies: {
        AssumeCdkDeployRoles: assumeOnly(
          [
            `arn:${this.partition}:iam::${this.account}:role/${APP_DEPLOY_ROLE}`,
            ...bootstrapRoles("file-publishing"),
          ],
          // bootstrap の deploy のロールは、このスタックを含む、アカウントのどのスタックも操作できる
          ["deploy", "cfn-exec", "image-publishing"],
        ),
        // デプロイの後の e2e テスト用。Function URL を呼ぶには、両方の操作の許可が要る
        InvokeDevApi: new PolicyDocument({
          statements: [
            new PolicyStatement({
              actions: ["lambda:InvokeFunctionUrl"],
              resources: [devFunctions],
              conditions: { StringEquals: { "lambda:FunctionUrlAuthType": "AWS_IAM" } },
            }),
            new PolicyStatement({
              actions: ["lambda:InvokeFunction"],
              resources: [devFunctions],
              conditions: { Bool: { "lambda:InvokedViaFunctionUrl": "true" } },
            }),
          ],
        }),
      },
    });
    Validations.of(deployRole).acknowledge({
      id: `AwsSolutions::AwsSolutions-IAM5[Resource::${devFunctions.replace(this.partition, "<AWS::Partition>")}]`,
      reason:
        "関数の名前の後半は CloudFormation が決めるので、アプリのスタックの名前で始まるものに絞る",
    });

    const stackArn = (name: string) =>
      `arn:${this.partition}:cloudformation:${this.region}:${this.account}:stack/${name}/*`;
    const appStack = stackArn(APP_STACK);
    const bootstrapStack = stackArn("CDKToolkit");
    const assets = `arn:${this.partition}:s3:::cdk-${QUALIFIER}-assets-${this.account}-${this.region}/*`;
    // アプリのスタックのデプロイで、CDK が引き受ける（docs/decisions/0013）。
    // 操作は、CDK の CLI が変更セットでデプロイするときに呼ぶものを選んだ。スタックの削除は入れない
    const appDeployRole = new Role(this, "AppDeployRole", {
      roleName: APP_DEPLOY_ROLE,
      assumedBy: deployRole,
      maxSessionDuration: Duration.hours(1),
      inlinePolicies: {
        DeployDevStack: new PolicyDocument({
          statements: [
            new PolicyStatement({
              sid: "UpdateDevStack",
              actions: [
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
              resources: [appStack],
            }),
            new PolicyStatement({
              sid: "ReadBootstrapStack",
              actions: ["cloudformation:DescribeStacks"],
              resources: [bootstrapStack],
            }),
            new PolicyStatement({
              sid: "PassExecutionRole",
              actions: ["iam:PassRole"],
              resources: bootstrapRoles("cfn-exec"),
              conditions: {
                StringEquals: { "iam:PassedToService": "cloudformation.amazonaws.com" },
              },
            }),
            // 変更セットを作るとき、CloudFormation が、呼び出した人の権限で読む
            new PolicyStatement({
              sid: "ReadTemplate",
              actions: ["s3:GetObject"],
              resources: [assets],
            }),
            new PolicyStatement({
              sid: "ReadBootstrapVersion",
              actions: ["ssm:GetParameter", "ssm:GetParameters"],
              resources: [
                `arn:${this.partition}:ssm:${this.region}:${this.account}:parameter/cdk-bootstrap/${QUALIFIER}/version`,
              ],
            }),
          ],
        }),
      },
    });
    const acknowledge = (resources: string[], reason: string) =>
      Validations.of(appDeployRole).acknowledge(
        ...resources.map((resource) => ({
          id: `AwsSolutions::AwsSolutions-IAM5[Resource::${resource.replace(this.partition, "<AWS::Partition>")}]`,
          reason,
        })),
      );
    acknowledge(
      [appStack, bootstrapStack],
      "ARN の最後は、CloudFormation が決めるスタックの ID。名前は 1 つに絞っている",
    );
    acknowledge([assets], "ファイルの名前は中身のハッシュなので、前もって決められない");
  }
}
