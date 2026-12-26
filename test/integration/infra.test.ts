import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, test } from "vitest";
import { NiteruLabStack } from "../../infra/lib/niteru-lab-stack";

// CloudFormation テンプレートを生成して、インフラの仕様を確認する。
// Floci は IAM 認証を検証しないため、認証の設定はここで守る
describe("NiteruLabStack", () => {
  let template: Template;

  beforeAll(() => {
    const app = new App();
    const stack = new NiteruLabStack(app, "Test", {
      env: { account: "000000000000", region: "ap-northeast-1" },
    });
    template = Template.fromStack(stack);
  });

  test("Lambda は Node.js 24 で動き、辞書の場所を環境変数で渡す", () => {
    template.hasResourceProperties("AWS::Lambda::Function", {
      Runtime: "nodejs24.x",
      Handler: "index.handler",
      Environment: { Variables: { KUROMOJI_DIC_PATH: "/var/task/dict" } },
    });
  });

  // Lambda の CPU はメモリに比例する。減らすと、辞書の読み込みと初回の応答が遅くなる
  test("Lambda には、vCPU 1 個分の CPU が付くメモリ（1769 MB）を割り当てる", () => {
    template.hasResourceProperties("AWS::Lambda::Function", { MemorySize: 1769 });
  });

  test("Function URL は IAM 認証を必須にし、誰でも呼べる状態にしない", () => {
    template.resourceCountIs("AWS::Lambda::Url", 1);
    template.hasResourceProperties("AWS::Lambda::Url", { AuthType: "AWS_IAM" });
    template.resourcePropertiesCountIs("AWS::Lambda::Permission", { Principal: "*" }, 0);
  });

  test("Lambda のロールは、自分のロググループへの書き込みだけを許す", () => {
    const [logGroupId] = Object.keys(template.findResources("AWS::Logs::LogGroup"));
    template.resourceCountIs("AWS::IAM::Role", 1);
    template.hasResourceProperties("AWS::IAM::Role", {
      ManagedPolicyArns: Match.absent(),
      Policies: Match.absent(),
    });
    template.resourceCountIs("AWS::IAM::Policy", 1);
    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: [
          {
            Effect: "Allow",
            Action: ["logs:CreateLogStream", "logs:PutLogEvents"],
            Resource: { "Fn::GetAtt": [logGroupId, "Arn"] },
          },
        ],
      },
    });
    template.hasResourceProperties("AWS::Lambda::Function", {
      LoggingConfig: { LogGroup: { Ref: logGroupId } },
    });
  });

  test("ログは 30 日で消え、スタックを消したら一緒に消える", () => {
    template.hasResource("AWS::Logs::LogGroup", {
      Properties: { RetentionInDays: 30 },
      DeletionPolicy: "Delete",
    });
  });

  test("Function URL を出力する", () => {
    template.hasOutput("FunctionUrl", { Value: Match.anyValue() });
  });
});
