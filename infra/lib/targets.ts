import type { Environment } from "aws-cdk-lib";

/** どのデプロイ先でも東京リージョンにそろえる */
const REGION = "ap-northeast-1";
/** Floci のアカウント（既定値） */
const FLOCI_ACCOUNT = "000000000000";

/**
 * デプロイ先（context の target）から、スタックの名前と環境を決める。
 * dev のアカウントは、CDK の CLI がプロファイルの認証情報から設定する CDK_DEFAULT_ACCOUNT を使い、
 * コードには書かない（docs/decisions/0004）
 */
export function stackFor(
  target: unknown,
  env: Record<string, string | undefined>,
): {
  id: string;
  env: Required<Pick<Environment, "account" | "region">>;
  /** GitHub Actions 用の OIDC のスタックも作るか（本物の AWS だけ） */
  githubOidc: boolean;
} {
  switch (target) {
    case "local":
      return {
        id: "NiteruLab-Local",
        env: { account: FLOCI_ACCOUNT, region: REGION },
        githubOidc: false,
      };
    case "dev": {
      const account = env["CDK_DEFAULT_ACCOUNT"];
      // 認証情報がないまま、本物向けのテンプレートを作らない
      if (account === undefined || !/^\d{12}$/.test(account) || account === FLOCI_ACCOUNT) {
        throw new Error(
          "本物の AWS のアカウントが分かりません。pnpm cdk:aws から、AWS_PROFILE のセッションに aws sso login でログインしてから実行してください",
        );
      }
      return { id: "NiteruLab-Dev", env: { account, region: REGION }, githubOidc: true };
    }
    default:
      throw new Error(
        `未対応のデプロイ先です: ${String(target)}。pnpm cdk:local か pnpm cdk:aws から実行してください`,
      );
  }
}
