import { App, DefaultStackSynthesizer, PermissionsBoundary } from "aws-cdk-lib";
import { GitHubOidcStack } from "../lib/github-oidc-stack";
import { addNagChecks } from "../lib/nag";
import { NiteruLabStack } from "../lib/niteru-lab-stack";
import { stackFor } from "../lib/targets";

const app = new App();
addNagChecks(app);

// デプロイ先は context の target で選ぶ。pnpm cdk:local が local（Floci）、
// pnpm cdk:aws が dev（本物の AWS）を指定する
const { id, env, githubOidc, boundary, deployRole } = stackFor(
  app.node.tryGetContext("target"),
  process.env,
);
new NiteruLabStack(app, id, {
  env,
  // 境界のないロールは、CloudFormation の実行ロールが作れない（docs/decisions/0011）
  ...(boundary !== undefined && { permissionsBoundary: PermissionsBoundary.fromName(boundary) }),
  // bootstrap の deploy のロールは、アカウントのどのスタックも操作できるので使わない（docs/decisions/0013）
  ...(deployRole !== undefined && {
    synthesizer: new DefaultStackSynthesizer({
      deployRoleArn: `arn:\${AWS::Partition}:iam::\${AWS::AccountId}:role/${deployRole}`,
    }),
  }),
});

// GitHub Actions が引き受けるロール。管理者が手元からだけデプロイする（docs/decisions/0005）
if (githubOidc) {
  new GitHubOidcStack(app, "NiteruLab-GitHubOidc", { env });
}
