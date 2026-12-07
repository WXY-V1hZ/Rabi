import { assert, it } from "@effect/vitest";
import { assertEquals } from "@effect/vitest/utils";
import {
  PairingUnavailable,
  RateLimited,
  type CheckResponse,
  type PairResponse,
  type TokenResponse,
} from "@rabi/contracts";
import {
  Cause,
  Clock,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schema,
  Sink,
  Stream,
} from "effect";
import { CliError } from "effect/cli";
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";
import { ChildProcessSpawner as Spawner } from "effect/process";
import { TestClock } from "effect/testing";
import { expectTypeOf } from "vitest";
import { ApiClient } from "@/api";
import { login } from "@/cli/login";
import { Browser, BrowserOpenError } from "@/cli/services/Browser";
import { Credential, CredentialStore, CredentialStoreError } from "@/cli/services/CredentialStore";
import { Daemon, DaemonNotInstalled, DaemonOperationFailed } from "@/cli/services/Daemon";
import { ExecutorConfig } from "@/config";

const serverUrl = new URL("https://rabi.example.test/gateway");
const approvalUrl = "https://rabi.example.test/gateway/device/auth?userCode=ABCD1234";
const pairing = {
  userCode: "ABCD1234",
  deviceCode: "a".repeat(64),
  expiresInSeconds: 25,
  pollIntervalSeconds: 5,
} satisfies typeof PairResponse.Encoded;
const deviceId = "b2714cfe-b3b0-4b7d-984e-86ec4b7b68e6";
const userId = "2a3eb26a-57c6-43a8-a1e1-d2b9331eed0e";
const accessToken = "b".repeat(64);
const previousAccessToken = "c".repeat(64);
const decodeCredential = Schema.decodeUnknownSync(Credential);
const credentials = decodeCredential({ deviceId, userId, accessToken });
const previousCredentials = decodeCredential({
  deviceId,
  userId,
  accessToken: previousAccessToken,
});
const pending = () => Response.json({ status: "pending" } satisfies typeof TokenResponse.Encoded);
const approved = () =>
  Response.json({
    status: "ok",
    deviceId,
    userId,
    accessToken,
  } satisfies typeof TokenResponse.Encoded);
const validCredential = () =>
  Response.json({ deviceId, userId } satisfies typeof CheckResponse.Encoded);
const invalidCredential = () =>
  Response.json(
    { _tag: "InvalidDeviceCredential" },
    { status: 401, headers: { "WWW-Authenticate": 'Bearer error="invalid_token"' } },
  );
const badRequest = () => new Response(null, { status: 400 });
const rateLimited = (seconds: number) => () =>
  new Response(null, { status: 429, headers: { "Retry-After": String(seconds) } });
const unavailable = () => Response.json({ _tag: "PairingUnavailable" }, { status: 404 });
const lostResponse = () => new Error("Connection closed before the response reached the device");

function setup(
  options: {
    readonly initialCredentials?: typeof credentials;
    readonly openBrowser?: Effect.Effect<void, BrowserOpenError>;
    readonly loadError?: CredentialStoreError;
    readonly saveError?: CredentialStoreError;
    readonly systemctlLoadState?: "loaded" | "not-found";
    readonly systemctlExitCode?: number;
    readonly checkReply?: () => Response;
    readonly pairReply?: () => Response;
    readonly replies?: ReadonlyArray<() => Response | Error>;
    readonly repeatReply?: () => Response;
  } = {},
) {
  const checkedAuthorizations: Array<string | undefined> = [];
  const pairRequests: string[] = [];
  const openedUrls: string[] = [];
  const pollTimes: number[] = [];
  const pairingRequested = Deferred.makeUnsafe<void>();
  let storedCredentials = Option.fromUndefinedOr(options.initialCredentials);
  let startRequests = 0;
  const spawner = Spawner.make((command) =>
    Effect.sync(() => {
      const isShow = command._tag === "StandardCommand" && command.args.includes("show");
      if (!isShow) startRequests += 1;
      const code = Spawner.ExitCode(isShow ? 0 : (options.systemctlExitCode ?? 0));
      const stdout = isShow
        ? Stream.make(
            `LoadState=${options.systemctlLoadState ?? "loaded"}\nActiveState=inactive\n`,
          ).pipe(Stream.encodeText)
        : Stream.empty;
      return Spawner.makeHandle({
        pid: Spawner.ProcessId(1),
        exitCode: Effect.succeed(code),
        exitStatus: Effect.succeed({ _tag: "Exited", code }),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout,
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      });
    }),
  );

  const http = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      if (url.pathname.endsWith("/check")) {
        assert.strictEqual(request.method, "GET");
        checkedAuthorizations.push(request.headers.authorization);
        const response = options.checkReply?.();
        if (!response) return assert.fail("Unexpected credential check");
        return HttpClientResponse.fromWeb(request, response);
      }

      assert.isUndefined(request.headers.authorization);
      if (url.pathname.endsWith("/pair")) {
        pairRequests.push(url.pathname);
        const response = options.pairReply?.() ?? Response.json(pairing, { status: 201 });
        yield* Deferred.succeed(pairingRequested, undefined);
        return HttpClientResponse.fromWeb(request, response);
      }

      assert.ok(url.pathname.endsWith("/token"), `Unexpected request to ${url.href}`);
      const tokenRequest = yield* HttpClientRequest.toWeb(request).pipe(Effect.orDie);
      const payload: unknown = yield* Effect.promise(() => tokenRequest.json());
      assert.deepEqual(payload, { deviceCode: pairing.deviceCode });
      const reply = options.replies?.[pollTimes.length] ?? options.repeatReply;
      if (!reply) return assert.fail("Unexpected token request");
      pollTimes.push(yield* Clock.currentTimeMillis);
      const response = reply();
      if (response instanceof Error) {
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request, cause: response }),
        });
      }
      return HttpClientResponse.fromWeb(request, response);
    }),
  );

  const runLogin = login().pipe(
    Effect.provide(
      Layer.effect(ApiClient, ApiClient.make).pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
      ),
    ),
    Effect.provideService(ExecutorConfig, {
      hostname: "test-device",
      authRelativeUrl: "device/auth",
      serverUrl,
      credentialFilePath: "/unused/credential.json",
    }),
    Effect.provideService(Browser, {
      open: (url) =>
        Effect.gen(function* () {
          openedUrls.push(url.href);
          yield* options.openBrowser ?? Effect.void;
        }),
    }),
    Effect.provideService(CredentialStore, {
      load: Effect.suspend(() =>
        options.loadError ? Effect.fail(options.loadError) : Effect.succeed(storedCredentials),
      ),
      save: (credential) =>
        Effect.gen(function* () {
          if (options.saveError) return yield* options.saveError;
          storedCredentials = Option.some(credential);
        }),
      clear: Effect.sync(() => {
        storedCredentials = Option.none();
      }),
    }),
    Effect.provide(Daemon.layer),
    Effect.provideService(Spawner.ChildProcessSpawner, spawner),
  );

  const runThroughPairing = Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(runLogin);
    yield* Deferred.await(pairingRequested);
    yield* TestClock.adjust("25 seconds");
    return yield* Fiber.join(fiber);
  });

  return {
    runLogin,
    runThroughPairing,
    checkedAuthorizations,
    pairRequests,
    openedUrls,
    pollTimes,
    waitForPairing: Deferred.await(pairingRequested),
    readCredentials: () => storedCredentials,
    startRequestCount: () => startRequests,
  };
}

it.effect("已有设备凭据通过校验时跳过配对并保留凭据", () =>
  Effect.gen(function* () {
    const fixture = setup({ initialCredentials: credentials, checkReply: validCredential });

    yield* fixture.runLogin;

    assert.deepEqual(fixture.checkedAuthorizations, [`Bearer ${accessToken}`]);
    assert.deepEqual(fixture.pairRequests, []);
    assert.deepEqual(fixture.openedUrls, []);
    assertEquals(fixture.readCredentials(), Option.some(credentials));
    assert.strictEqual(fixture.startRequestCount(), 0);
  }),
);

it.effect("设备凭据明确失效时重新配对并保存新凭据", () =>
  Effect.gen(function* () {
    const fixture = setup({
      initialCredentials: previousCredentials,
      checkReply: invalidCredential,
      replies: [approved],
    });

    yield* fixture.runLogin;

    assert.deepEqual(fixture.checkedAuthorizations, [`Bearer ${previousAccessToken}`]);
    assert.lengthOf(fixture.pairRequests, 1);
    assertEquals(fixture.readCredentials(), Option.some(credentials));
    assert.strictEqual(fixture.startRequestCount(), 1);
  }),
);

it.effect("旧凭据失效但重新配对失败时保留旧凭据", () =>
  Effect.gen(function* () {
    const fixture = setup({
      initialCredentials: previousCredentials,
      checkReply: invalidCredential,
      pairReply: badRequest,
    });

    yield* Effect.flip(fixture.runLogin);

    assert.lengthOf(fixture.pairRequests, 1);
    assertEquals(fixture.readCredentials(), Option.some(previousCredentials));
    assert.strictEqual(fixture.startRequestCount(), 0);
  }),
);

it.effect.each([{ status: 401 }, { status: 503 }])(
  "收到无法确认凭据状态的 HTTP $status 时停止登录并保留凭据",
  ({ status }) =>
    Effect.gen(function* () {
      const fixture = setup({
        initialCredentials: credentials,
        checkReply: () => new Response(null, { status }),
      });

      const error = yield* Effect.flip(fixture.runLogin);

      expectTypeOf(error).toEqualTypeOf<CliError.UserError>();
      assert.instanceOf(error, CliError.UserError);
      const cause = error.cause;
      assert.ok(HttpClientError.isHttpClientError(cause));
      assert.strictEqual(cause.response?.status, status);
      assert.deepEqual(fixture.pairRequests, []);
      assert.deepEqual(fixture.openedUrls, []);
      assertEquals(fixture.readCredentials(), Option.some(credentials));
    }),
);

it.effect("按服务端最短间隔轮询并在批准后保存设备凭据", () =>
  Effect.gen(function* () {
    const fixture = setup({ replies: [pending, approved] });
    const fiber = yield* Effect.forkChild(fixture.runLogin);

    yield* fixture.waitForPairing;
    yield* TestClock.adjust("4 seconds");
    assert.ok(Option.isNone(fixture.readCredentials()));
    yield* TestClock.adjust("21 seconds");
    yield* Fiber.join(fiber);

    assert.deepEqual(fixture.checkedAuthorizations, []);
    const [firstPoll, secondPoll] = fixture.pollTimes;
    assert.lengthOf(fixture.pollTimes, 2);
    assert.isAtLeast(secondPoll - firstPoll, pairing.pollIntervalSeconds * 1_000);
    assertEquals(fixture.readCredentials(), Option.some(credentials));
  }),
);

it.effect("浏览器打开失败时仍可领取设备凭据", () =>
  Effect.gen(function* () {
    const fixture = setup({
      openBrowser: Effect.fail(new BrowserOpenError({ message: "Test browser unavailable" })),
      replies: [pending, approved],
    });
    const fiber = yield* Effect.forkChild(fixture.runLogin);

    yield* fixture.waitForPairing;
    yield* TestClock.adjust("25 seconds");
    yield* Fiber.join(fiber);
    assert.include(fixture.openedUrls, approvalUrl);
    assertEquals(fixture.readCredentials(), Option.some(credentials));
  }),
);

it.effect("浏览器唤起尚未完成时仍可领取设备凭据", () =>
  Effect.gen(function* () {
    const fixture = setup({
      openBrowser: Effect.never,
      replies: [pending, approved],
    });
    const fiber = yield* Effect.forkChild(fixture.runLogin);

    yield* fixture.waitForPairing;
    yield* TestClock.adjust("25 seconds");
    yield* Fiber.join(fiber);

    assert.include(fixture.openedUrls, approvalUrl);
    assertEquals(fixture.readCredentials(), Option.some(credentials));
  }),
);

it.effect.each([
  { retryAfterSeconds: 2, expectedDelay: 5_000 },
  { retryAfterSeconds: 8, expectedDelay: 8_000 },
])(
  "限流要求等待 $retryAfterSeconds 秒时，至少等待 $expectedDelay 毫秒后再次兑换",
  ({ retryAfterSeconds, expectedDelay }) =>
    Effect.gen(function* () {
      const fixture = setup({
        replies: [rateLimited(retryAfterSeconds), pending, approved],
      });
      const fiber = yield* Effect.forkChild(fixture.runLogin);

      yield* fixture.waitForPairing;
      yield* TestClock.adjust("25 seconds");
      yield* Fiber.join(fiber);
      const [limitedAt, pendingAt, approvedAt] = fixture.pollTimes;
      assert.lengthOf(fixture.pollTimes, 3);
      assert.isAtLeast(pendingAt - limitedAt, expectedDelay);
      assert.isAtLeast(approvedAt - pendingAt, pairing.pollIntervalSeconds * 1_000);
      assertEquals(fixture.readCredentials(), Option.some(credentials));
    }),
);

it.effect.each([
  {
    scenario: "服务端一直返回待批准",
    reply: pending,
    maxPolls: undefined,
  },
  {
    scenario: "限流等待超过配对有效期",
    reply: rateLimited(30),
    maxPolls: 1,
  },
])("配对到期即停止兑换并提示重新登录（$scenario）", ({ reply, maxPolls }) =>
  Effect.gen(function* () {
    const fixture = setup({ repeatReply: reply });
    const failure = yield* Effect.forkChild(Effect.flip(fixture.runLogin));

    yield* fixture.waitForPairing;
    yield* TestClock.adjust(24_999);
    assert.isUndefined(failure.pollUnsafe());
    assert.isNotEmpty(fixture.pollTimes);
    if (maxPolls !== undefined) assert.isAtMost(fixture.pollTimes.length, maxPolls);
    const countBeforeExpiration = fixture.pollTimes.length;

    yield* TestClock.adjust(1);
    const error = yield* Fiber.join(failure);
    assert.instanceOf(error, CliError.UserError);
    assert.include(error.message, "rabi login");

    yield* TestClock.adjust("30 seconds");
    assert.lengthOf(fixture.pollTimes, countBeforeExpiration);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);

it.effect("发起配对被服务端拒绝时报告请求无效并停止登录", () =>
  Effect.gen(function* () {
    const fixture = setup({ pairReply: badRequest });

    const error = yield* Effect.flip(fixture.runLogin);
    assert.instanceOf(error, CliError.UserError);
    assert.instanceOf(error.cause, HttpApiError.BadRequest);
    assert.deepEqual(fixture.openedUrls, []);
    assert.deepEqual(fixture.pollTimes, []);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);

it.effect("发起配对遇到限流时提示等待时间并结束登录", () =>
  Effect.gen(function* () {
    const retryAfterSeconds = 17;
    const fixture = setup({ pairReply: rateLimited(retryAfterSeconds) });

    const error = yield* Effect.flip(fixture.runLogin);

    assert.instanceOf(error, CliError.UserError);
    assert.instanceOf(error.cause, RateLimited);
    assert.include(error.message, String(retryAfterSeconds));
    assert.deepEqual(fixture.openedUrls, []);
    assert.deepEqual(fixture.pollTimes, []);
  }),
);

it.effect("兑换请求被服务端拒绝时报告请求无效并结束轮询", () =>
  Effect.gen(function* () {
    const fixture = setup({ replies: [badRequest] });

    const error = yield* Effect.flip(fixture.runThroughPairing);
    assert.instanceOf(error, CliError.UserError);
    assert.instanceOf(error.cause, HttpApiError.BadRequest);
    yield* TestClock.adjust("25 seconds");
    assert.lengthOf(fixture.pollTimes, 1);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);

it.effect.each([
  {
    scenario: "JSON 无效",
    reply: () => new Response("{", { headers: { "Content-Type": "application/json" } }),
  },
  {
    scenario: "设备凭据不符合契约",
    reply: () => Response.json({ status: "ok", deviceId, userId, accessToken: "invalid" }),
  },
])("兑换成功响应违反协议时结束登录 ($scenario)", ({ reply }) =>
  Effect.gen(function* () {
    const fixture = setup({ replies: [reply, approved] });

    const error = yield* Effect.flip(fixture.runThroughPairing);
    assert.instanceOf(error, CliError.UserError);
    assert.instanceOf(error.cause, Schema.SchemaError);
    assert.lengthOf(fixture.pollTimes, 1);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);

it.effect("服务端判定配对失效后提示重新登录并停止兑换", () =>
  Effect.gen(function* () {
    const fixture = setup({ replies: [pending, unavailable] });
    const failure = yield* Effect.forkChild(Effect.flip(fixture.runLogin));

    yield* fixture.waitForPairing;
    yield* TestClock.adjust("25 seconds");
    const error = yield* Fiber.join(failure);
    assert.instanceOf(error, CliError.UserError);
    assert.instanceOf(error.cause, PairingUnavailable);
    assert.include(error.message, "rabi login");

    yield* TestClock.adjust("30 seconds");
    assert.lengthOf(fixture.pollTimes, 2);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);

it.effect.each([
  { scenario: "收到响应前传输失败", reply: lostResponse },
  {
    scenario: "成功响应体中断",
    reply: () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.error(new Error("Connection closed while reading the response body"));
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  },
])("在当前配对中重试兑换并领取原设备凭据 ($scenario)", ({ reply }) =>
  Effect.gen(function* () {
    const fixture = setup({ replies: [reply, approved] });
    const fiber = yield* Effect.forkChild(fixture.runLogin);

    yield* fixture.waitForPairing;
    yield* TestClock.adjust("20 seconds");
    yield* Fiber.join(fiber);

    assert.strictEqual(fixture.pairRequests.length, 1);
    const [firstPoll, retryAt] = fixture.pollTimes;
    assert.lengthOf(fixture.pollTimes, 2);
    assert.isAtLeast(retryAt - firstPoll, pairing.pollIntervalSeconds * 1_000);
    assertEquals(fixture.readCredentials(), Option.some(credentials));
  }),
);

it.effect("等待批准时中断登录会停止轮询并保持凭据为空", () =>
  Effect.gen(function* () {
    const fixture = setup({ repeatReply: pending });
    const fiber = yield* Effect.forkChild(fixture.runLogin);

    yield* fixture.waitForPairing;
    yield* TestClock.adjust("10 seconds");
    assert.isNotEmpty(fixture.pollTimes);
    const countBeforeInterrupt = fixture.pollTimes.length;
    yield* Fiber.interrupt(fiber);
    const exit = yield* Fiber.await(fiber);
    assert.ok(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));

    yield* TestClock.adjust("30 seconds");
    assert.lengthOf(fixture.pollTimes, countBeforeInterrupt);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);

it.effect("读取已有凭据失败时报告登录错误并停止设备配对", () =>
  Effect.gen(function* () {
    const loadError = new CredentialStoreError({
      operation: "load",
      path: "/unused/credential.json",
      message: "设备凭据格式不正确",
    });
    const fixture = setup({ loadError });

    const error = yield* Effect.flip(fixture.runLogin);
    assert.instanceOf(error, CliError.UserError);
    assert.instanceOf(error.cause, CredentialStoreError);
    assert.propertyVal(error.cause, "operation", "load");
    assert.deepEqual(fixture.pairRequests, []);
    assert.deepEqual(fixture.openedUrls, []);
  }),
);

it.effect("保存设备凭据失败时报告登录错误且跳过 daemon 启动", () =>
  Effect.gen(function* () {
    const saveError = new CredentialStoreError({
      operation: "save",
      path: "/unused/credential.json",
      message: "无法保存设备凭据",
    });
    const fixture = setup({ saveError, replies: [approved] });

    const error = yield* Effect.flip(fixture.runThroughPairing);
    assert.instanceOf(error, CliError.UserError);
    assert.instanceOf(error.cause, CredentialStoreError);
    assert.propertyVal(error.cause, "operation", "save");
    assert.ok(Option.isNone(fixture.readCredentials()));
    assert.strictEqual(fixture.startRequestCount(), 0);
  }),
);

it.effect("本地服务不存在时保留设备凭据并跳过启动", () =>
  Effect.gen(function* () {
    const fixture = setup({ replies: [approved], systemctlLoadState: "not-found" });

    const error = yield* Effect.flip(fixture.runThroughPairing);

    assertEquals(fixture.readCredentials(), Option.some(credentials));
    assert.instanceOf(error, CliError.UserError);
    assert.instanceOf(error.cause, DaemonNotInstalled);
    assert.strictEqual(fixture.startRequestCount(), 0);
  }),
);

it.effect("已安装的服务重启返回退出码 5 时报告执行失败并保留设备凭据", () =>
  Effect.gen(function* () {
    const fixture = setup({ replies: [approved], systemctlExitCode: 5 });

    const error = yield* Effect.flip(fixture.runThroughPairing);

    assertEquals(fixture.readCredentials(), Option.some(credentials));
    assert.instanceOf(error, CliError.UserError);
    assert.instanceOf(error.cause, DaemonOperationFailed);
    assert.propertyVal(error.cause, "operation", "restart");
  }),
);
