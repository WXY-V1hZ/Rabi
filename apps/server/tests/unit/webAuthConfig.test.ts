import { ConfigProvider, Effect, Exit, Layer, Option, Redacted } from "effect";
import { assert, expect, it } from "vitest";
import { ServerConfig } from "../../src/config.ts";

const loadConfig = (env: Record<string, string> = {}) =>
  ServerConfig.pipe(
    Effect.map(({ webAuth }) => webAuth),
    Effect.provide(
      ServerConfig.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))),
    ),
  );

it("本地默认来源允许 HTTP，缺少 GitHub 凭据时关闭登录", async () => {
  const config = await Effect.runPromise(loadConfig());

  expect(config.origin.origin).toBe("http://localhost:3000");
  expect(config.secureCookies).toBe(false);
  expect(Option.isNone(config.github)).toBe(true);
});

it("生产环境使用 HTTPS Cookie，并加载脱敏的 GitHub 凭据", async () => {
  const config = await Effect.runPromise(
    loadConfig({
      NODE_ENV: "production",
      RABI_WEB_ORIGIN: "https://rabi.example.test",
      RABI_GITHUB_CLIENT_ID: "test-client",
      RABI_GITHUB_CLIENT_SECRET: "test-secret",
    }),
  );

  expect(config.origin.origin).toBe("https://rabi.example.test");
  expect(config.secureCookies).toBe(true);
  assert.ok(Option.isSome(config.github));
  expect(config.github.value.clientId).toBe("test-client");
  expect(Redacted.isRedacted(config.github.value.clientSecret)).toBe(true);
  expect(Redacted.value(config.github.value.clientSecret)).toBe("test-secret");
});

it.each(["RABI_GITHUB_CLIENT_ID", "RABI_GITHUB_CLIENT_SECRET"])(
  "仅配置 %s 时关闭 GitHub 登录",
  async (key) => {
    const config = await Effect.runPromise(loadConfig({ [key]: "test-value" }));

    expect(Option.isNone(config.github)).toBe(true);
  },
);

it.each([
  ["production", "http://localhost:3000"],
  ["development", "http://rabi.example.test"],
  ["production", "https://rabi.example.test/web"],
  ["production", "https://rabi.example.test/?returnTo=%2F"],
])("%s 环境拒绝将 %s 用作 Web 来源", async (environment, origin) => {
  const exit = await Effect.runPromiseExit(
    loadConfig({ NODE_ENV: environment, RABI_WEB_ORIGIN: origin }),
  );

  expect(Exit.isFailure(exit)).toBe(true);
});
