import { assert, it } from "@effect/vitest";
import { PairingUnavailable, type PairResponse, type TokenResponse } from "@rabi/contracts";
import {
  Cause,
  Clock,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";
import { TestClock, TestConsole } from "effect/testing";
import { ApiClient } from "@/api";
import { login, PairingExpired } from "@/cli/login";
import { Browser, BrowserOpenError } from "@/cli/services/Browser";
import { CredentialStore, CredentialStoreError } from "@/cli/services/CredentialStore";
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
const accessToken = "b".repeat(64);
const credentials = { deviceId, accessToken: Redacted.make(accessToken) };
const pending = () => Response.json({ status: "pending" } satisfies typeof TokenResponse.Encoded);
const approved = () =>
  Response.json({ status: "ok", deviceId, accessToken } satisfies typeof TokenResponse.Encoded);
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
    readonly pairReply?: () => Response;
    readonly replies?: ReadonlyArray<() => Response | Error>;
  } = {},
) {
  const pairRequests: string[] = [];
  const openedUrls: string[] = [];
  const pollTimes: number[] = [];
  const firstPoll = Deferred.makeUnsafe<void>();
  let storedCredentials = Option.fromUndefinedOr(options.initialCredentials);

  const http = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      if (url.pathname.endsWith("/pair")) {
        pairRequests.push(url.pathname);
        const response = options.pairReply?.() ?? Response.json(pairing, { status: 201 });
        return HttpClientResponse.fromWeb(request, response);
      }

      assert.ok(url.pathname.endsWith("/token"), `Unexpected request to ${url}`);
      const reply = options.replies?.[pollTimes.length];
      if (!reply) return assert.fail("Unexpected token request");
      pollTimes.push(yield* Clock.currentTimeMillis);
      yield* Deferred.succeed(firstPoll, undefined);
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
      rabiHomeDir: "/unused",
      credentialRelativeFilePath: "credential.json",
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
      save: ({ deviceId, accessToken }) =>
        Effect.gen(function* () {
          if (options.saveError) return yield* Effect.fail(options.saveError);
          storedCredentials = Option.some({ deviceId, accessToken });
        }),
      clear: Effect.sync(() => {
        storedCredentials = Option.none();
      }),
    }),
  );

  return {
    runLogin,
    pairRequests,
    openedUrls,
    pollTimes,
    waitForFirstPoll: Deferred.await(firstPoll),
    readCredentials: () => storedCredentials,
  };
}

it.effect("已有设备凭据时提示已授权并跳过设备配对", () =>
  Effect.gen(function* () {
    const fixture = setup({ initialCredentials: credentials });

    yield* fixture.runLogin;

    assert.deepEqual(yield* TestConsole.logLines, ["已授权"]);
    assert.deepEqual(fixture.pairRequests, []);
    assert.deepEqual(fixture.openedUrls, []);
    assert.deepEqual(fixture.readCredentials(), Option.some(credentials));
  }),
);

it.effect("只公开确认用短码，按服务端间隔轮询并在批准后保存设备凭据", () =>
  Effect.gen(function* () {
    const fixture = setup({ replies: [pending, approved] });
    const fiber = yield* Effect.forkChild(fixture.runLogin);

    yield* fixture.waitForFirstPoll;
    yield* TestClock.adjust(4_999);
    assert.deepEqual(fixture.openedUrls, [approvalUrl]);
    assert.ok((yield* TestConsole.logLines).includes(`授权地址：${approvalUrl}`));
    assert.deepEqual(fixture.pollTimes, [0]);
    assert.ok(Option.isNone(fixture.readCredentials()));

    yield* TestClock.adjust(1);
    yield* Fiber.join(fiber);

    assert.deepEqual(fixture.pollTimes, [0, 5_000]);
    assert.deepEqual(fixture.readCredentials(), Option.some(credentials));
    const output = (yield* TestConsole.logLines).join("\n");
    assert.ok(!output.includes(pairing.deviceCode));
    assert.ok(!output.includes(accessToken));
  }),
);

it.effect("浏览器打开失败时提示手动打开链接，仍可领取设备凭据", () =>
  Effect.gen(function* () {
    const fixture = setup({
      openBrowser: Effect.fail(new BrowserOpenError({ message: "Test browser unavailable" })),
      replies: [pending, approved],
    });
    const fiber = yield* Effect.forkChild(fixture.runLogin);

    yield* fixture.waitForFirstPoll;
    yield* TestClock.adjust(0);
    const output = yield* TestConsole.logLines;
    assert.ok(output.some((line) => String(line).includes("请手动打开")));
    assert.ok(output.includes(`授权地址：${approvalUrl}`));

    yield* TestClock.adjust("5 seconds");
    yield* Fiber.join(fiber);
    assert.deepEqual(fixture.readCredentials(), Option.some(credentials));
  }),
);

it.effect("浏览器唤起尚未完成时继续兑换，并在登录结束时取消唤起任务", () =>
  Effect.gen(function* () {
    const browserStarted = yield* Deferred.make<void>();
    const browserCancelled = yield* Deferred.make<void>();
    const fixture = setup({
      openBrowser: Deferred.succeed(browserStarted, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() => Deferred.succeed(browserCancelled, undefined)),
      ),
      replies: [pending, approved],
    });
    const fiber = yield* Effect.forkChild(fixture.runLogin);

    yield* Deferred.await(browserStarted);
    yield* fixture.waitForFirstPoll;
    yield* TestClock.adjust("5 seconds");
    yield* Fiber.join(fiber);

    assert.deepEqual(fixture.readCredentials(), Option.some(credentials));
    assert.isTrue(yield* Deferred.isDone(browserCancelled));
  }),
);

it.effect.each([
  { retryAfterSeconds: 2, expectedDelay: 5_000 },
  { retryAfterSeconds: 8, expectedDelay: 8_000 },
])(
  "限流要求等待 $retryAfterSeconds 秒时，等待 $expectedDelay 毫秒后再次兑换",
  ({ retryAfterSeconds, expectedDelay }) =>
    Effect.gen(function* () {
      const fixture = setup({
        replies: [rateLimited(retryAfterSeconds), pending, approved],
      });
      const fiber = yield* Effect.forkChild(fixture.runLogin);

      yield* fixture.waitForFirstPoll;
      yield* TestClock.adjust(expectedDelay - 1);
      assert.deepEqual(fixture.pollTimes, [0]);
      assert.ok(Option.isNone(fixture.readCredentials()));

      yield* TestClock.adjust(1);
      assert.deepEqual(fixture.pollTimes, [0, expectedDelay]);

      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(fiber);
      assert.deepEqual(fixture.pollTimes, [0, expectedDelay, expectedDelay + 5_000]);
      assert.deepEqual(fixture.readCredentials(), Option.some(credentials));
    }),
);

it.effect.each([
  {
    scenario: "服务端一直返回待批准",
    replies: [pending, pending, pending, pending, pending],
    pollTimes: [0, 5_000, 10_000, 15_000, 20_000],
  },
  {
    scenario: "限流等待超过配对有效期",
    replies: [rateLimited(30)],
    pollTimes: [0],
  },
])("配对到期即结束并提示重试（$scenario）", ({ replies, pollTimes }) =>
  Effect.gen(function* () {
    const fixture = setup({ replies });
    const failure = yield* Effect.forkChild(Effect.flip(fixture.runLogin));

    yield* fixture.waitForFirstPoll;
    yield* TestClock.adjust(24_999);
    assert.isUndefined(failure.pollUnsafe());
    assert.deepEqual(fixture.pollTimes, pollTimes);

    yield* TestClock.adjust(1);
    assert.ok((yield* Fiber.join(failure)) instanceof PairingExpired);
    assert.ok((yield* TestConsole.logLines).includes("授权超时，请重试"));

    yield* TestClock.adjust("30 seconds");
    assert.deepEqual(fixture.pollTimes, pollTimes);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);

it.effect("发起配对被服务端拒绝时报告请求无效并停止登录", () =>
  Effect.gen(function* () {
    const fixture = setup({ pairReply: badRequest });

    const error = yield* Effect.flip(fixture.runLogin);

    assert.instanceOf(error, HttpApiError.BadRequest);
    assert.deepEqual(fixture.openedUrls, []);
    assert.deepEqual(fixture.pollTimes, []);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);

it.effect("兑换请求被服务端拒绝时报告请求无效并结束轮询", () =>
  Effect.gen(function* () {
    const fixture = setup({ replies: [badRequest] });

    const error = yield* Effect.flip(fixture.runLogin);

    assert.instanceOf(error, HttpApiError.BadRequest);
    yield* TestClock.adjust("25 seconds");
    assert.deepEqual(fixture.pollTimes, [0]);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);

it.effect("兑换成功响应的设备凭据不符合契约时拒绝保存", () =>
  Effect.gen(function* () {
    const fixture = setup({
      replies: [() => Response.json({ status: "ok", deviceId, accessToken: "invalid" })],
    });

    const error = yield* Effect.flip(fixture.runLogin);

    assert.instanceOf(error, Schema.SchemaError);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);

it.effect("服务端判定配对失效后停止兑换并提示重新登录", () =>
  Effect.gen(function* () {
    const fixture = setup({ replies: [pending, unavailable] });
    const failure = yield* Effect.forkChild(Effect.flip(fixture.runLogin));

    yield* fixture.waitForFirstPoll;
    yield* TestClock.adjust("5 seconds");
    assert.ok((yield* Fiber.join(failure)) instanceof PairingUnavailable);
    assert.ok((yield* TestConsole.logLines).includes("配对已失效，请重试"));

    yield* TestClock.adjust("30 seconds");
    assert.deepEqual(fixture.pollTimes, [0, 5_000]);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);

// 设计要求复用当前配对。当前 CLI 收到传输错误后直接退出。
it.effect.fails("兑换响应丢失时在当前配对中重试并领取原设备凭据", () =>
  Effect.gen(function* () {
    const fixture = setup({ replies: [lostResponse, approved] });
    const fiber = yield* Effect.forkChild(fixture.runLogin);

    yield* fixture.waitForFirstPoll;
    yield* TestClock.adjust("20 seconds");
    yield* Fiber.join(fiber);

    assert.strictEqual(fixture.pairRequests.length, 1);
    assert.deepEqual(fixture.readCredentials(), Option.some(credentials));
  }),
);

it.effect("等待批准时中断登录会停止轮询并保持凭据为空", () =>
  Effect.gen(function* () {
    const fixture = setup({ replies: [pending] });
    const fiber = yield* Effect.forkChild(fixture.runLogin);

    yield* fixture.waitForFirstPoll;
    yield* Fiber.interrupt(fiber);
    const exit = yield* Fiber.await(fiber);
    assert.ok(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));

    yield* TestClock.adjust("30 seconds");
    assert.deepEqual(fixture.pollTimes, [0]);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);

it.effect("读取已有凭据失败时返回存储错误并停止设备配对", () =>
  Effect.gen(function* () {
    const loadError = new CredentialStoreError({
      operation: "load",
      path: "/unused/credential.json",
      message: "设备凭据格式不正确",
    });
    const fixture = setup({ loadError });

    assert.strictEqual(yield* Effect.flip(fixture.runLogin), loadError);
    assert.deepEqual(fixture.pairRequests, []);
    assert.deepEqual(fixture.openedUrls, []);
  }),
);

it.effect("配对获批后保存失败时返回存储错误", () =>
  Effect.gen(function* () {
    const saveError = new CredentialStoreError({
      operation: "save",
      path: "/unused/credential.json",
      message: "无法保存设备凭据",
    });
    const fixture = setup({ saveError, replies: [approved] });

    assert.strictEqual(yield* Effect.flip(fixture.runLogin), saveError);
    assert.ok(Option.isNone(fixture.readCredentials()));
  }),
);
