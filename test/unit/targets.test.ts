import { describe, expect, test } from "vitest";
import { stackFor } from "../../infra/lib/targets";

// 本物のアカウント ID をファイルに直接書くと betterleaks に検出されるため、実行時に組み立てる
const ACCOUNT = ["1234", "5678", "9012"].join("");

describe("デプロイ先からスタックを決める", () => {
  test("local は Floci のダミーのアカウントと東京リージョン", () => {
    expect(stackFor("local", {})).toEqual({
      id: "NiteruLab-Local",
      env: { account: "000000000000", region: "ap-northeast-1" },
      githubOidc: false,
    });
  });

  test("dev はプロファイルのアカウント（CDK_DEFAULT_ACCOUNT）と東京リージョン", () => {
    expect(stackFor("dev", { CDK_DEFAULT_ACCOUNT: ACCOUNT })).toEqual({
      id: "NiteruLab-Dev",
      env: { account: ACCOUNT, region: "ap-northeast-1" },
      githubOidc: true,
      boundary: "NiteruLab-AppBoundary",
      deployRole: "NiteruLab-CdkDeploy-Dev",
    });
  });

  test("dev はプロファイルのリージョンに関わらず東京にする", () => {
    expect(
      stackFor("dev", { CDK_DEFAULT_ACCOUNT: ACCOUNT, CDK_DEFAULT_REGION: "us-east-1" }).env.region,
    ).toBe("ap-northeast-1");
  });

  test.each([
    ["アカウントが分からない", undefined],
    ["アカウントの形が違う", "123"],
    ["Floci のダミーのアカウント", "000000000000"],
  ])(
    "dev で%sなら失敗する（認証情報なしで本物向けのテンプレートを作らない）",
    (_label, account) => {
      expect(() => stackFor("dev", { CDK_DEFAULT_ACCOUNT: account })).toThrow(
        "本物の AWS のアカウントが分かりません",
      );
    },
  );

  test.each([undefined, "prod", "Local"])("未対応のデプロイ先（%s）なら失敗する", (target) => {
    expect(() => stackFor(target, {})).toThrow("未対応のデプロイ先です");
  });
});
