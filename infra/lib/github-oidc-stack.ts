import { Duration, Stack, type StackProps } from "aws-cdk-lib";
import {
  Effect,
  OidcProviderNative,
  PolicyDocument,
  PolicyStatement,
  Role,
  WebIdentityPrincipal,
} from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";

const REPOSITORY = "iwafuchi/niteru-lab";
const ISSUER = "token.actions.githubusercontent.com";
/** CDK の bootstrap の既定の qualifier。bootstrap で変えたら、ここも変える */
const QUALIFIER = "hnb659fds";

/**
 * GitHub Actions が OIDC で引き受けるロール（docs/decisions/0005）。
 * 自分の権限を変えられないよう、管理者が pnpm cdk:aws で手元からだけデプロイする
 */
export class GitHubOidcStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    // ガードレールのスタックなので、誤って消さないようにする
    super(scope, id, { ...props, terminationProtection: true });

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
          new PolicyStatement({
            actions: ["sts:AssumeRole"],
            resources: bootstrapRoles(...allowed),
          }),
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
        AssumeCdkLookupRoleOnly: assumeOnly(
          ["lookup"],
          ["deploy", "cfn-exec", "file-publishing", "image-publishing"],
        ),
      },
    });

    // Dev へのデプロイ用。Environment dev（main ブランチからだけ使える）に限る
    new Role(this, "DeployRole", {
      roleName: "NiteruLab-GitHub-Deploy",
      assumedBy: github("environment:dev"),
      maxSessionDuration: Duration.hours(1),
      inlinePolicies: {
        AssumeCdkDeployRoles: assumeOnly(
          ["deploy", "file-publishing"],
          ["cfn-exec", "image-publishing"],
        ),
      },
    });
  }
}
