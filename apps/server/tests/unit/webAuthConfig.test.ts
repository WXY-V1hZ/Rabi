import { ConfigProvider, Duration, Effect, Layer, Option, Redacted } from "effect";
import { assert, expect, it } from "vitest";
import { ServerConfig } from "../../src/config.ts";

const loadConfig = (env: Record<string, string> = {}) =>
  ServerConfig.pipe(
    Effect.provide(
      ServerConfig.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))),
    ),
  );

it("缺少 GitHub 凭据时关闭登录", async () => {
  const { webAuth } = await Effect.runPromise(loadConfig());

  expect(Option.isNone(webAuth.github)).toBe(true);
});

it("从环境加载脱敏的 GitHub 凭据，并使用固定的 Server 配置", async () => {
  const config = await Effect.runPromise(
    loadConfig({
      RABI_SERVER_PORT: "9000",
      DATABASE_URL: "postgres://ignored.example.test/ignored",
      RABI_PAIRING_RATE_LIMIT: "2",
      RABI_PAIRING_RATE_WINDOW_SECONDS: "3",
      NODE_ENV: "production",
      RABI_WEB_ORIGIN: "https://rabi.example.test",
      RABI_GITHUB_CLIENT_ID: "test-client",
      RABI_GITHUB_CLIENT_SECRET: "test-secret",
    }),
  );

  expect(config.port).toBe(3001);
  expect(Redacted.value(config.databaseUrl)).toBe("postgres://rabi:rabi_dev@127.0.0.1:5432/rabi");
  expect(config.pairingRateLimit.limit).toBe(10);
  expect(Duration.toSeconds(config.pairingRateLimit.window)).toBe(60);

  const { webAuth } = config;
  expect(webAuth.origin.origin).toBe("http://localhost:3000");
  expect(webAuth.secureCookies).toBe(false);
  assert.ok(Option.isSome(webAuth.github));
  expect(webAuth.github.value.clientId).toBe("test-client");
  expect(Redacted.isRedacted(webAuth.github.value.clientSecret)).toBe(true);
  expect(Redacted.value(webAuth.github.value.clientSecret)).toBe("test-secret");
});

it.each(["RABI_GITHUB_CLIENT_ID", "RABI_GITHUB_CLIENT_SECRET"])(
  "仅配置 %s 时关闭 GitHub 登录",
  async (key) => {
    const { webAuth } = await Effect.runPromise(loadConfig({ [key]: "test-value" }));

    expect(Option.isNone(webAuth.github)).toBe(true);
  },
);
