import type { PairResponse } from "@rabi/contracts";
import { Console, Duration, Effect, Option, Schedule } from "effect";
import type { CliError } from "effect/cli";
import { ExecutorConfig } from "../config.ts";
import { ApiClient } from "../api.ts";
import { Browser } from "./services/Browser.ts";
import { Credential, CredentialStore } from "./services/CredentialStore.ts";
import { Daemon } from "./services/Daemon.ts";
import { toCliError } from "./errors.ts";

const awaitApproval = Effect.fn("executor.awaitApproval")(function* (
  pairing: typeof PairResponse.Type,
) {
  const api = yield* ApiClient;
  return yield* api.auth.token({ payload: { deviceCode: pairing.deviceCode } }).pipe(
    Effect.catchReason("HttpClientError", "TransportError", () =>
      Effect.succeed({ status: "pending" } as const),
    ),
    Effect.catchTag("TimeoutError", () => Effect.succeed({ status: "pending" } as const)),
    Effect.repeat({
      schedule: Schedule.spaced(Duration.seconds(pairing.pollIntervalSeconds)),
      while: (token) => token.status === "pending",
    }),
    Effect.filterOrElse(
      (token) => token.status === "ok",
      () => Effect.die(new Error("配对轮询提前结束")),
    ),
  );
});

export const login = Effect.fn("executor.login")(
  function* () {
    const api = yield* ApiClient;
    const credentialStore = yield* CredentialStore;

    const { hostname, deviceAuthUrl } = yield* ExecutorConfig;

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
      const authUrl = new URL(deviceAuthUrl);
      authUrl.searchParams.set("userCode", pairing.userCode);
      const browser = yield* Browser;
      yield* browser.open(authUrl).pipe(
        Effect.catchTag("BrowserOpenError", () =>
          Console.log("唤起浏览器失败，请手动打开下方链接"),
        ),
        Effect.forkChild,
      );
      yield* Console.log(`授权地址：${authUrl.href}`);
      return yield* awaitApproval(pairing);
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
    TimeoutError: toCliError("服务请求超时，请检查网络和服务地址后运行 rabi login 重试"),
    ServiceUnavailable: toCliError("服务暂不可用，请稍后运行 rabi login 重试"),
    SchemaError: toCliError("设备配对数据不符合协议，请检查 rabi 版本"),
    BadRequest: toCliError("设备配对请求无效，请检查 rabi 版本和设备名称"),
    HttpClientError: (error) =>
      toCliError(
        error.reason._tag === "TransportError"
          ? "无法与 Rabi 服务通信，请检查网络和服务地址"
          : "设备配对请求失败，Rabi 服务暂不可用，请联系管理员",
      )(error),
  }),
) satisfies () => Effect.Effect<void, CliError.UserError, unknown>;
