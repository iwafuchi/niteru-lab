import { App } from "aws-cdk-lib";
import { NiteruLabStack } from "../lib/niteru-lab-stack";
import { stackFor } from "../lib/targets";

const app = new App();

// デプロイ先は context の target で選ぶ。pnpm cdk:local が local（Floci）、
// pnpm cdk:aws が dev（本物の AWS）を指定する
const { id, env } = stackFor(app.node.tryGetContext("target"), process.env);
new NiteruLabStack(app, id, { env });
