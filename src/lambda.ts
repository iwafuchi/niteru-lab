// AWS Lambda 用のエントリポイント（CDK の NodejsFunction からデプロイする）
import { handle } from "@hono/aws-lambda";
import { app } from "./app";
import { loadPhrases } from "./search";

// 辞書の読み込みと、フレーズの読みの準備を Lambda の初期化フェーズで済ませ、最初のリクエストを待たせない
await loadPhrases();

export const handler = handle(app);
