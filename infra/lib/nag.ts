import { type App, Validations } from "aws-cdk-lib";
import { AwsSolutionsChecks, ServerlessChecks } from "cdk-nag";

/**
 * cdk-nag で、AWS の推奨から外れた設定を検査する（docs/decisions/0009）。
 * エラーの指摘があると synth が失敗するので、diff と deploy も止まる。
 * 従わない指摘は、対象のコンストラクトで理由を書いて許容する（Validations.of(...).acknowledge）
 */
export function addNagChecks(app: App): void {
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app), new ServerlessChecks(app));
}
