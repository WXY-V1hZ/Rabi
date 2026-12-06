import { Console, Duration, Effect, Option, Schema } from "effect";
import { ExecutorConfig } from "../config.ts";
import { ApiClient } from "../api.ts";
import { Browser } from "./services/Browser.ts";
import { CredentialStore } from "./services/CredentialStore.ts";
import { Daemon } from "./services/Daemon.ts";

export class PairingExpired extends Schema.TaggedError<
  PairingExpired,
  { readonly brand: unique symbol }
>()("PairingExpired", {}) {}

export const login = Effect.fn("executor.login")(function* () {
  // TODO: 多用户使用同一个executor以及授权的撤消
  const credentialStore = yield* CredentialStore;
  const credential = yield* credentialStore.load;
  if (Option.isSome(credential)) {
    return yield* Console.log("已授权");
  }

  const { hostname, serverUrl, authRelativeUrl } = yield* ExecutorConfig;
  const api = yield* ApiClient;

  const pairing = yield* api.auth.pair({
    payload: {
      deviceName: hostname,
    },
  });

  const token = yield* Effect.gen(function* () {
    // 构造完整的授权地址
    const authBaseUrl = new URL(serverUrl);
    if (!authBaseUrl.pathname.endsWith("/")) {
      authBaseUrl.pathname += "/";
    }
    const authUrl = new URL(authRelativeUrl, authBaseUrl);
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
    Effect.tapErrorTag("PairingExpired", () => Console.log("授权超时，请运行 rabi login 重试")),
    Effect.tapErrorTag("PairingUnavailable", () =>
      Console.log("配对已失效，请运行 rabi login 重试"),
    ),
  );

  yield* credentialStore.save(token);

  const daemon = yield* Daemon;
  yield* daemon.start.pipe(
    Effect.tapErrorTag("DaemonStartError", () =>
      Console.error("设备已添加，但服务启动失败。请运行 rabi restart 重试"),
    ),
  );
});
