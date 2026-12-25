import { App, Stack } from "aws-cdk-lib";
import { Bucket } from "aws-cdk-lib/aws-s3";
import { describe, expect, test } from "vitest";
import { GitHubOidcStack } from "../../infra/lib/github-oidc-stack";
import { addNagChecks } from "../../infra/lib/nag";
import { NiteruLabStack } from "../../infra/lib/niteru-lab-stack";

const env = { account: "000000000000", region: "ap-northeast-1" };

/** cdk-nag の検査を付けたアプリにスタックを足し、synth する */
function synth(build: (app: App) => Stack[]) {
  const app = new App();
  addNagChecks(app);
  build(app);
  return app.synth();
}

describe("cdk-nag の検査（docs/decisions/0009）", () => {
  // pnpm synth は Floci 向けのスタックだけを作るので、本物の AWS だけにあるスタックもここで検査する
  test("どちらのスタックにも、許容していないエラーの指摘がない", () => {
    const assembly = synth((app) => [
      new NiteruLabStack(app, "Api", { env }),
      new GitHubOidcStack(app, "GitHubOidc", { env }),
    ]);
    expect(assembly.stacks).toHaveLength(2);
  });

  test("推奨から外れた設定があれば、synth が失敗する", () => {
    expect(() =>
      synth((app) => {
        const stack = new Stack(app, "Bad", { env });
        // 暗号化されない通信を拒否していないバケット
        return [Stack.of(new Bucket(stack, "Bucket"))];
      }),
    ).toThrow("AwsSolutions-S10");
  });
});
