import { Console, Duration, Effect, Schema } from "effect";
import { ExecutorConfig } from "../config.ts";
import { ApiClient } from "../api.ts";
import { Browser } from "./services/Browser.ts";

export class PairingExpired extends Schema.TaggedError<PairingExpired>()("PairingExpired", {}) {}

export const login = Effect.fn("executor.login")(function* () {
  const config = yield* ExecutorConfig;
  const api = yield* ApiClient;

  const pairing = yield* api.auth.pair({
    payload: {
      deviceName: config.hostname,
    },
  });

  const token = yield* Effect.gen(function* () {
    // 构造完整的授权地址
    const authUrl = new URL(config.authUrl);
    authUrl.searchParams.set("userCode", pairing.userCode);
    // 后台唤起浏览器
    const browser = yield* Browser;
    yield* browser.open(authUrl).pipe(
      Effect.catchTag("BrowserOpenError", () => Console.log("唤起浏览器失败，请手动打开下方链接")),
      Effect.forkChild,
    );
    yield* Console.log(`授权地址：${authUrl.href}`);
    // 轮询获取 Token
    while (true) {
      let interval = pairing.pollIntervalSeconds;
      const token = yield* api.auth
        .token({
          payload: {
            deviceCode: pairing.deviceCode,
          },
        })
        .pipe(
          Effect.catchTag("RateLimited", (error) => {
            interval = Math.max(interval, error.retryAfterSeconds);
            return Effect.succeed({
              status: "pending",
            } as const);
          }),
        );
      if (token.status === "ok") {
        return token;
      }
      yield* Effect.sleep(Duration.seconds(interval));
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: Duration.seconds(pairing.expiresInSeconds),
      orElse: () => Effect.fail(new PairingExpired()),
    }),
    Effect.catchTags({
      PairingExpired: (error) =>
        Console.log("授权超时，请运行 rabi login 重试").pipe(Effect.andThen(Effect.fail(error))),
      PairingUnavailable: (error) =>
        Console.log("配对已失效，请运行 rabi login 重试").pipe(Effect.andThen(Effect.fail(error))),
    }),
  );

  // TODO 保存凭据
  yield* Console.log(token);
  // TODO 拉起 daemon
  yield* Console.log("requestDaemonStart");
});
