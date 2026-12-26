import {
  type Stack,
  DefaultStackSynthesizer,
  type ISynthesisSession,
  type SynthesizeStackArtifactOptions,
  Validations,
} from "aws-cdk-lib";
import { ManagedPolicy, PolicyStatement } from "aws-cdk-lib/aws-iam";

/** 自動でデプロイするスタック。名前を付けずに作ったリソースは、名前がこれと - で始まる */
export const APP_STACK = "NiteruLab-Dev";
/** CDK の bootstrap の既定の qualifier。bootstrap で変えたら、ここも変える */
export const QUALIFIER = "hnb659fds";
/** アプリのロールに必ず付ける、権限の境界の名前 */
export const APP_BOUNDARY = "NiteruLab-AppBoundary";
/**
 * アプリのスタックをデプロイするときに、CDK が引き受けるロールの名前（docs/decisions/0013）。
 * 実行ロールは「アプリのスタックの名前 + -」で始まるロールを変えられるので、その形にしない
 */
export const APP_DEPLOY_ROLE = "NiteruLab-CdkDeploy-Dev";
/** bootstrap の --cloudformation-execution-policies に渡すポリシーの名前 */
export const EXECUTION_POLICY = "NiteruLab-CfnExecution";

/**
 * CloudFormation の実行ロールに渡せる権限と、アプリのロールの権限の境界（docs/decisions/0011）。
 * アプリのスタックに新しい種類のリソースを足すときは、ここに権限を足して、管理者が先にデプロイする
 */
export function addDeployGuardrails(stack: Stack): void {
  const { partition, region, account } = stack;
  const arn = (service: string, resource: string) =>
    `arn:${partition}:${service}:${region}:${account}:${resource}`;
  const appRoles = `arn:${partition}:iam::${account}:role/${APP_STACK}-*`;
  const appFunctions = arn("lambda", `function:${APP_STACK}-*`);
  const appLogGroups = arn("logs", `log-group:${APP_STACK}-*`);

  // アプリのロールは、どんなポリシーを付けても、ここにある権限しか使えない
  const boundary = new ManagedPolicy(stack, "AppBoundary", {
    managedPolicyName: APP_BOUNDARY,
    description: "Maximum permissions of the roles in the app stack",
    statements: [
      new PolicyStatement({
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [appLogGroups],
      }),
    ],
  });

  // 操作は、CloudFormation のリソースの仕様（handlers の permissions）から、使うものを選んだ
  const assets = `arn:${partition}:s3:::cdk-${QUALIFIER}-assets-${account}-${region}/*`;
  const execution = new ManagedPolicy(stack, "ExecutionPolicy", {
    managedPolicyName: EXECUTION_POLICY,
    description: "What CloudFormation can do when it deploys the app stack",
    statements: [
      new PolicyStatement({
        sid: "LogGroups",
        actions: [
          "logs:CreateLogGroup",
          "logs:DeleteLogGroup",
          "logs:DeleteRetentionPolicy",
          "logs:DescribeIndexPolicies",
          "logs:GetDataProtectionPolicy",
          "logs:ListTagsForResource",
          "logs:PutRetentionPolicy",
          "logs:TagResource",
          "logs:UntagResource",
        ],
        resources: [appLogGroups],
      }),
      new PolicyStatement({
        sid: "FindLogGroups",
        // 対象を名前で絞れない読み取り
        actions: ["logs:DescribeLogGroups", "logs:DescribeResourcePolicies"],
        resources: ["*"],
      }),
      new PolicyStatement({
        sid: "Functions",
        // lambda:AddPermission は入れない。関数を誰でも呼べる状態にできるため
        actions: [
          "lambda:CreateFunction",
          "lambda:DeleteFunction",
          "lambda:DeleteFunctionConcurrency",
          "lambda:DeleteFunctionUrlConfig",
          "lambda:GetFunction",
          "lambda:GetFunctionCodeSigningConfig",
          "lambda:GetFunctionRecursionConfig",
          "lambda:GetFunctionScalingConfig",
          "lambda:GetFunctionUrlConfig",
          "lambda:GetRuntimeManagementConfig",
          "lambda:PutFunctionConcurrency",
          "lambda:PutFunctionRecursionConfig",
          "lambda:PutRuntimeManagementConfig",
          "lambda:TagResource",
          "lambda:UntagResource",
          "lambda:UpdateFunctionCode",
          "lambda:UpdateFunctionConfiguration",
        ],
        resources: [appFunctions],
      }),
      new PolicyStatement({
        sid: "FunctionUrlsWithIamAuth",
        actions: ["lambda:CreateFunctionUrlConfig", "lambda:UpdateFunctionUrlConfig"],
        resources: [appFunctions],
        conditions: { StringEquals: { "lambda:FunctionUrlAuthType": "AWS_IAM" } },
      }),
      new PolicyStatement({
        sid: "Roles",
        // iam:DeleteRolePermissionsBoundary は入れない。境界を外せると、上限の意味がなくなるため
        actions: [
          "iam:DeleteRole",
          "iam:GetRole",
          "iam:GetRolePolicy",
          "iam:ListAttachedRolePolicies",
          "iam:ListRolePolicies",
          "iam:TagRole",
          "iam:UntagRole",
          "iam:UpdateAssumeRolePolicy",
          "iam:UpdateRole",
          "iam:UpdateRoleDescription",
        ],
        resources: [appRoles],
      }),
      new PolicyStatement({
        sid: "GrantOnlyWithinBoundary",
        actions: [
          "iam:CreateRole",
          "iam:DeleteRolePolicy",
          "iam:PutRolePermissionsBoundary",
          "iam:PutRolePolicy",
        ],
        resources: [appRoles],
        conditions: { StringEquals: { "iam:PermissionsBoundary": boundary.managedPolicyArn } },
      }),
      new PolicyStatement({
        sid: "PassRolesToLambda",
        actions: ["iam:PassRole"],
        resources: [appRoles],
        conditions: { StringEquals: { "iam:PassedToService": "lambda.amazonaws.com" } },
      }),
      new PolicyStatement({
        sid: "ReadAssets",
        actions: ["s3:GetObject", "s3:GetObjectVersion"],
        resources: [assets],
      }),
      new PolicyStatement({
        sid: "ReadBootstrapVersion",
        actions: ["ssm:GetParameters"],
        resources: [arn("ssm", `parameter/cdk-bootstrap/${QUALIFIER}/version`)],
      }),
    ],
  });

  // cdk-nag の指摘のうち、理由があって従わないもの（docs/decisions/0009）。
  // 対象の ARN ごとに許容するので、ワイルドカードを足すと、また指摘される
  const acknowledge = (policy: ManagedPolicy, resources: string[], reason: string) =>
    Validations.of(policy).acknowledge(
      ...resources.map((resource) => ({
        id: `AwsSolutions::AwsSolutions-IAM5[Resource::${resource.replace(partition, "<AWS::Partition>")}]`,
        reason,
      })),
    );
  const generatedNames =
    "名前の後半は CloudFormation が決めるので、アプリのスタックの名前で始まるものに絞る";
  acknowledge(boundary, [appLogGroups], generatedNames);
  acknowledge(execution, [appLogGroups, appFunctions, appRoles], generatedNames);
  acknowledge(execution, [assets], "ファイルの名前は中身のハッシュなので、前もって決められない");
  acknowledge(execution, ["*"], "対象を名前で絞れない、ロググループの一覧の読み取りだけ");
}

/**
 * bootstrap の deploy と実行のロールを使わず、cdk を実行した人の権限でデプロイする。
 * 実行ロールは、ガードレールのスタックを更新できないように絞ってあるため。
 * CloudFormation は一度渡されたロールを覚えて使い続けるので、そもそも渡さないことにも意味がある。
 * テンプレートも、bootstrap のバケットからは読ませず、CloudFormation に直接送る。バケットには GitHub Actions も
 * 書き込めるので、差し替えられたテンプレートを、実行した人の権限で適用しうるため。
 * 差分の確認は、ほかのスタックと同じく lookup のロールで行う
 */
export class CallerCredentialsSynthesizer extends DefaultStackSynthesizer {
  protected override emitArtifact(
    session: ISynthesisSession,
    options: SynthesizeStackArtifactOptions = {},
  ): void {
    const {
      assumeRoleArn: _deploy,
      cloudFormationExecutionRoleArn: _execution,
      stackTemplateAssetObjectUrl: _templateUrl,
      ...rest
    } = options;
    super.emitArtifact(session, rest);
  }
}
