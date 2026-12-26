import path from "node:path";
import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  Validations,
} from "aws-cdk-lib";
import { Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { FunctionUrlAuthType, Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction, OutputFormat } from "aws-cdk-lib/aws-lambda-nodejs";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import type { Construct } from "constructs";

// Lambda の中で kuromoji の辞書を置く場所（デプロイパッケージは /var/task に展開される）
const DICT_DIR = "/var/task/dict";

export class NiteruLabStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // Lambda に自動で作らせると、ログが無期限に残り、スタックを消しても残る
    const logGroup = new LogGroup(this, "ApiLogGroup", {
      retention: RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    // 標準のロールは、アカウント内のすべてのロググループに書ける管理ポリシーを使う。
    // 自分のロググループへの書き込みだけを許す
    const role = new Role(this, "ApiRole", {
      assumedBy: new ServicePrincipal("lambda.amazonaws.com"),
    });
    logGroup.grantWrite(role);

    const api = new NodejsFunction(this, "ApiFunction", {
      role,
      logGroup,
      entry: path.join(import.meta.dirname, "../../src/lambda.ts"),
      handler: "handler",
      runtime: Runtime.NODEJS_24_X,
      // 辞書（約 18MB）の読み込みがあるため、CPU の割り当ても増えるよう多めにする
      // 1769 MB（vCPU 1 個分）に増やしても、初回の応答は速くならなかった（2026-12-26 に Dev で計測）
      memorySize: 1024,
      timeout: Duration.seconds(10),
      environment: { KUROMOJI_DIC_PATH: DICT_DIR },
      bundling: {
        // src/lambda.ts は top-level await と import.meta を使うため ESM で出力する
        format: OutputFormat.ESM,
        target: "node24",
        mainFields: ["module", "main"],
        // kuromoji など CommonJS の依存が require を使えるようにする
        banner:
          "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
        commandHooks: {
          beforeBundling: () => [],
          beforeInstall: () => [],
          // esbuild は辞書ファイルを含めないので、バンドルの横にコピーする
          afterBundling: (inputDir, outputDir) => [
            `cp -rL ${inputDir}/node_modules/kuromoji/dict ${outputDir}/dict`,
          ],
        },
      },
    });

    // cdk-nag の指摘のうち、理由があって従わないもの（docs/decisions/0009）
    Validations.of(api).acknowledge(
      ...["AwsSolutions::AwsSolutions-L1", "Serverless::Serverless-LambdaLatestVersion"].map(
        (rule) => ({
          id: rule,
          reason:
            "Node.js 24 はサポート中の LTS で、手元と CI の版もそろえている。上げるときはまとめて上げる",
        }),
      ),
      {
        id: "Serverless::Serverless-LambdaDLQ",
        reason: "DLQ は非同期の呼び出しにだけ効く。この関数は Function URL から同期で呼ばれる",
      },
      {
        id: "Serverless::Serverless-LambdaTracing",
        reason:
          "今は関数が 1 つで、ほかのサービスを呼ばない。外部の API を呼ぶようになったら見直す",
      },
    );

    // 非公開の API にするため、IAM 認証（SigV4 の署名）を必須にする
    const url = api.addFunctionUrl({ authType: FunctionUrlAuthType.AWS_IAM });

    new CfnOutput(this, "FunctionUrl", { value: url.url });
  }
}
