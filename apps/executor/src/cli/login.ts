import { Console, Duration, Effect, Option } from "effect";
import type { CliError } from "effect/cli";
import { ExecutorConfig } from "../config.ts";
import { ApiClient } from "../api.ts";
import { Browser } from "./services/Browser.ts";
import { Credential, CredentialStore } from "./services/CredentialStore.ts";
import { Daemon } from "./services/Daemon.ts";
import { toCliError } from "./errors.ts";

export const login = Effect.fn("executor.login")(
  function* () {
    const api = yield* ApiClient;
    const credentialStore = yield* CredentialStore;

    const { hostname, serverUrl, authRelativeUrl } = yield* ExecutorConfig;

    // 检查是否已有凭据
    const credential = yield* credentialStore.load.pipe(
      Effect.catchTag("CredentialStoreError", toCliError("读取凭据失败")),
    );
    if (Option.isSome(credential)) {
      const device = yield* api.auth.check(credential.value.accessToken).pipe(
        Effect.asSome,
        Effect.catchTag("InvalidDeviceCredential", () => Effect.succeedNone),
      );
      if (Option.isSome(device)) {
        return yield* Console.log("该设备已被绑定");
      }
    }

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
        Effect.catchTag("BrowserOpenError", () =>
          Console.log("唤起浏览器失败，请手动打开下方链接"),
        ),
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
            Effect.catchReason("HttpClientError", "TransportError", () =>
              Effect.succeed({ status: "pending" } as const),
            ),
          );
        if (token.status === "ok") {
          return token;
        }
        yield* Effect.sleep(Duration.seconds(interval));
      }
    }).pipe(
      Effect.timeoutOrElse({
        duration: Duration.seconds(pairing.expiresInSeconds),
        orElse: () => Effect.fail(toCliError("配对已失效，请运行 rabi login 重试")()),
      }),
      Effect.catchTags({
        PairingUnavailable: toCliError("配对已失效，请运行 rabi login 重试"),
      }),
    );

    yield* credentialStore
      .save(Credential.make(token))
      .pipe(
        Effect.catchTag(
          "CredentialStoreError",
          toCliError("设备已添加，但凭据保存失败。请运行 rabi login 重试"),
        ),
      );

    const daemon = yield* Daemon;
    yield* daemon.restart.pipe(
      Effect.catchTags({
        DaemonNotInstalled: toCliError("设备已添加，但本地服务不存在。安装后请运行 rabi restart"),
        DaemonOperationFailed: toCliError("设备已添加，但服务启动失败。请运行 rabi restart 重试"),
      }),
    );
  },
  Effect.catchTags({
    RateLimited: (error) => toCliError(`服务器繁忙，请 ${error.retryAfterSeconds} 秒后再试`)(error),
    SchemaError: toCliError("设备配对数据不符合协议，请检查 rabi 版本"),
    BadRequest: toCliError("服务端拒绝了设备请求，请检查网络状态"),
    HttpClientError: (error) =>
      toCliError(
        error.reason._tag === "TransportError"
          ? "无法与 Rabi 服务通信，请检查网络和服务地址"
          : "设备配对请求失败，Rabi 服务暂不可用，请联系管理员",
      )(error),
  }),
) satisfies () => Effect.Effect<void, CliError.UserError, unknown>;
