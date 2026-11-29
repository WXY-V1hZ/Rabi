import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import {
  Clock,
  ConfigProvider,
  DateTime,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Redacted,
} from "effect";
import { Command } from "effect/cli";
import { HttpClient, HttpServerResponse } from "effect/http";
import { TestClock, TestConsole } from "effect/testing";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { login } from "../src/cli/login.ts";
import { ServerUrl } from "../src/config.ts";
import { OAuthService } from "../src/services/OAuthService.ts";
import { RabiHttpClient } from "../src/services/RabiHttpClient.ts";
import { loadExecutorCredential } from "../src/storage/ExecutorCredential.ts";

const identitySecret = "A".repeat(43);
const serverUrl = "https://rabi.example.test";

it.effect("默认使用本机 Server 地址，拒绝远程 HTTP 地址", () =>
  Effect.gen(function* () {
    const defaultUrl = yield* ServerUrl.parse(ConfigProvider.fromUnknown({}));
    expect(defaultUrl.href).toBe("http://127.0.0.1:3000/");

    const error = yield* ServerUrl.parse(
      ConfigProvider.fromUnknown({
        RABI_SERVER_URL: "http://rabi.example.test",
      }),
    ).pipe(Effect.flip);
    expect(error._tag).toBe("ConfigError");
  }),
);

const oauthLayerFor = Effect.fnUntraced(function* (
  httpClient: HttpClient.HttpClient,
) {
  const directory = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "rabi-oauth-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  );
  const identityPath = join(directory, "identity-secret");
  yield* Effect.promise(() =>
    writeFile(identityPath, identitySecret, { mode: 0o600 }),
  );

  const layer = OAuthService.layer.pipe(
    Layer.provide(RabiHttpClient.layer),
    Layer.provide(Layer.succeed(HttpClient.HttpClient, httpClient)),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          RABI_SERVER_URL: serverUrl,
          RABI_EXECUTOR_IDENTITY_PATH: identityPath,
        }),
      ),
    ),
  );
  return {
    layer,
    identityPath,
    credentialPath: `${identityPath}.credentials.json`,
  };
});

const startAuthorization = (
  tokenResponses: readonly (
    | HttpServerResponse.HttpServerResponse
    | "timeout"
  )[],
) => {
  return Effect.gen(function* () {
    const exchanges = [
      {
        path: "/oauth/device/code",
        response: HttpServerResponse.jsonUnsafe({
          device_code: "test-device-code",
          user_code: "RABI-1234",
          verification_uri: "https://rabi.example.test/device",
          expires_in: 60,
          interval: 1,
        }),
      },
      ...tokenResponses.map((response) => {
        return { path: "/oauth/token", response };
      }),
    ];
    const requests: string[] = [];
    const prompts: unknown[] = [];
    const shown = yield* Deferred.make<void>();
    const httpClient = HttpClient.make((request, url) =>
      Effect.gen(function* () {
        const exchange = exchanges.shift();
        if (exchange === undefined) {
          return yield* Effect.die(
            new Error(`意外的请求：${request.method} ${url.pathname}`),
          );
        }
        expect(request.method).toBe("POST");
        expect(url.origin).toBe(serverUrl);
        expect(url.pathname).toBe(exchange.path);
        if (request.body._tag !== "Uint8Array") {
          return yield* Effect.die(new Error("预期为表单请求"));
        }
        const params = new URLSearchParams(
          new TextDecoder().decode(request.body.body),
        );
        expect(params.get("client_id")).toBe("rabi-cli");
        expect(params.get("executor_identity_secret")).toBe(
          exchange.path === "/oauth/device/code" ? identitySecret : null,
        );
        requests.push(url.pathname);
        if (exchange.response === "timeout") return yield* Effect.never;
        return HttpServerResponse.toClientResponse(exchange.response, {
          request,
        });
      }),
    );
    const { layer, identityPath, credentialPath } =
      yield* oauthLayerFor(httpClient);
    const fiber = yield* Effect.gen(function* () {
      const service = yield* OAuthService;
      return yield* service.authorize((prompt) =>
        Effect.gen(function* () {
          prompts.push(prompt);
          yield* Deferred.succeed(shown, undefined);
        }),
      );
    }).pipe(Effect.provide(layer), Effect.forkChild);
    yield* Effect.raceFirst(Deferred.await(shown), Fiber.join(fiber));

    return { fiber, requests, prompts, identityPath, credentialPath };
  });
};

it.effect.each([
  { pollingError: "authorization_pending", retryDelayMs: 1000 },
  { pollingError: "slow_down", retryDelayMs: 6000 },
])("$pollingError 后按要求继续轮询", ({ pollingError, retryDelayMs }) =>
  Effect.gen(function* () {
    const { fiber, requests, prompts, identityPath, credentialPath } =
      yield* startAuthorization([
        HttpServerResponse.jsonUnsafe({ error: pollingError }, { status: 400 }),
        HttpServerResponse.jsonUnsafe({
          access_token: "test-access-token",
          token_type: "Bearer",
          expires_in: 3600,
          executor_id: "executor-test",
        }),
      ]);

    yield* TestClock.adjust(1000);
    expect(requests).toHaveLength(2);
    yield* TestClock.adjust(retryDelayMs - 1);
    expect(requests).toHaveLength(2);
    yield* TestClock.adjust(1);
    expect(requests).toHaveLength(3);
    const executorId = yield* Fiber.join(fiber);
    expect(executorId).toBe("executor-test");
    const receivedAt = yield* Clock.currentTimeMillis;
    const expiresAt = receivedAt + 3600 * 1000;
    const stored = yield* Effect.promise(() =>
      readFile(credentialPath, "utf8"),
    );
    expect(JSON.parse(stored)).toEqual({
      serverUrl: `${serverUrl}/`,
      executorId,
      accessToken: "test-access-token",
      expiresAt: new Date(expiresAt).toISOString(),
    });
    const loaded = yield* loadExecutorCredential(identityPath);
    if (loaded === null) {
      return yield* Effect.die(new Error("设备授权成功后应能读取本地凭据"));
    }
    expect(loaded.serverUrl.href).toBe(`${serverUrl}/`);
    expect(loaded.executorId).toBe(executorId);
    expect(Redacted.value(loaded.accessToken)).toBe("test-access-token");
    expect(DateTime.toEpochMillis(loaded.expiresAt)).toBe(expiresAt);
    if (process.platform !== "win32") {
      const file = yield* Effect.promise(() => stat(credentialPath));
      expect(file.mode & 0o777).toBe(0o600);
    }
    expect(prompts).toEqual([
      {
        verificationUri: "https://rabi.example.test/device",
        userCode: "RABI-1234",
      },
    ]);
  }),
);

it.effect("用户拒绝授权后停止轮询", () => {
  return Effect.gen(function* () {
    const { fiber, requests, credentialPath } = yield* startAuthorization([
      HttpServerResponse.jsonUnsafe(
        { error: "access_denied" },
        { status: 400 },
      ),
    ]);

    yield* TestClock.adjust("1 second");
    expect(requests).toHaveLength(2);

    yield* TestClock.adjust("60 seconds");
    const error = yield* Fiber.join(fiber).pipe(Effect.flip);

    expect(error._tag).toBe("DeviceAuthorizationDenied");
    expect(requests).toHaveLength(2);
    yield* Effect.promise(() =>
      expect(stat(credentialPath)).rejects.toMatchObject({ code: "ENOENT" }),
    );
  });
});

it.effect("等待批准期间出现的凭据不会被当前授权覆盖", () =>
  Effect.gen(function* () {
    const { fiber, credentialPath } = yield* startAuthorization([
      HttpServerResponse.jsonUnsafe({
        access_token: "test-access-token",
        token_type: "Bearer",
        expires_in: 3600,
        executor_id: "executor-test",
      }),
    ]);
    yield* Effect.promise(() =>
      writeFile(credentialPath, "existing credential", { mode: 0o600 }),
    );

    yield* TestClock.adjust("1 second");
    const error = yield* Fiber.join(fiber).pipe(Effect.flip);

    expect(error._tag).toBe("ExecutorCredentialAlreadySaved");
    expect(yield* Effect.promise(() => readFile(credentialPath, "utf8"))).toBe(
      "existing credential",
    );
  }),
);

it.effect("中断令牌轮询后清理本次凭据写入的临时目录", () =>
  Effect.gen(function* () {
    const { fiber, requests, credentialPath } = yield* startAuthorization([
      "timeout",
    ]);
    const directory = dirname(credentialPath);

    yield* TestClock.adjust("1 second");
    expect(requests).toEqual(["/oauth/device/code", "/oauth/token"]);
    const files = yield* Effect.promise(() => readdir(directory));
    expect(files.sort()).toEqual([
      expect.stringMatching(/^\.credentials-/),
      "identity-secret",
    ]);

    yield* Fiber.interrupt(fiber);

    expect(yield* Effect.promise(() => readdir(directory))).toEqual([
      "identity-secret",
    ]);
  }),
);

it.effect("单次轮询超时后按加倍的间隔重试", () =>
  Effect.gen(function* () {
    const { fiber, requests } = yield* startAuthorization([
      "timeout",
      HttpServerResponse.jsonUnsafe({
        access_token: "test-access-token",
        token_type: "Bearer",
        expires_in: 3600,
        executor_id: "executor-test",
      }),
    ]);

    yield* TestClock.adjust("1 second");
    expect(requests).toHaveLength(2);
    yield* TestClock.adjust("10 seconds");
    yield* TestClock.adjust(1999);
    expect(requests).toHaveLength(2);
    yield* TestClock.adjust(1);

    expect(yield* Fiber.join(fiber)).toBe("executor-test");
    expect(requests).toHaveLength(3);
  }),
);

it.effect("轮询被无效授权终止时保留遮蔽的协议错误", () =>
  Effect.gen(function* () {
    const description = "synthetic upstream diagnostic";
    const { fiber, requests } = yield* startAuthorization([
      HttpServerResponse.jsonUnsafe(
        { error: "invalid_grant", error_description: description },
        { status: 400 },
      ),
    ]);

    yield* TestClock.adjust("1 second");
    const error = yield* Fiber.join(fiber).pipe(Effect.flip);

    expect(error._tag).toBe("DeviceTokenExchangeFailed");
    const cause = error.cause;
    if (!Redacted.isRedacted(cause)) {
      return yield* Effect.die(new Error("轮询错误应遮蔽原始协议响应"));
    }
    expect(Redacted.value(cause)).toMatchObject({ error: "invalid_grant" });
    expect(JSON.stringify(error)).not.toContain(description);
    expect(requests).toHaveLength(2);
  }),
);

it.effect("CLI 发现已有本地凭据时停止发起授权", () =>
  Effect.gen(function* () {
    const httpClient = HttpClient.make(() =>
      Effect.die(new Error("已有本地凭据时不应发送授权请求")),
    );
    const { layer, credentialPath } = yield* oauthLayerFor(httpClient);
    const token = "existing-secret-token";
    yield* Effect.promise(() =>
      writeFile(credentialPath, token, { mode: 0o600 }),
    );

    const error = yield* Command.runWith(login, { version: "0.1.0" })([]).pipe(
      Effect.provide(Layer.mergeAll(NodeServices.layer, layer)),
      Effect.flip,
    );

    expect(error._tag).toBe("UserError");
    expect(yield* TestConsole.logLines).toEqual([]);
    const output = (yield* TestConsole.errorLines).join("\n");
    expect(output).toContain("此 Executor 实例已有本地连接凭据");
    expect(output).not.toContain(token);
    expect(yield* Effect.promise(() => readFile(credentialPath, "utf8"))).toBe(
      token,
    );
  }),
);

it.effect("发起授权失败时，CLI 只输出面向用户的错误提示", () =>
  Effect.gen(function* () {
    const description = "synthetic upstream request diagnostic";
    const httpClient = HttpClient.make((request) =>
      Effect.succeed(
        HttpServerResponse.toClientResponse(
          HttpServerResponse.jsonUnsafe(
            { error: "invalid_client", error_description: description },
            { status: 400 },
          ),
          { request },
        ),
      ),
    );
    const { layer } = yield* oauthLayerFor(httpClient);
    const error = yield* Command.runWith(login, { version: "0.1.0" })([]).pipe(
      Effect.provide(Layer.mergeAll(NodeServices.layer, layer)),
      Effect.flip,
    );

    expect(error._tag).toBe("UserError");
    const output = yield* TestConsole.errorLines;
    expect(output).toHaveLength(1);
    expect(output.join("\n")).toContain("设备授权申请失败");
    expect(output.join("\n")).not.toContain(description);
  }),
);
