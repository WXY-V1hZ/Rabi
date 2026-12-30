import { runDaemon } from "../daemon/index.ts";
import { Command } from "effect/cli";
import { login as loginHandler } from "./login.ts";
import { status as statusHandler } from "./status.ts";
import { restart as restartHandler } from "./restart.ts";
import { stop as stopHandler } from "./stop.ts";
import { Browser } from "./services/Browser.ts";
import { configureService } from "./services/platform.ts";
import { toCliError } from "./errors.ts";
import { Console, Effect, Layer } from "effect";
import { ApiClient } from "../api.ts";
import { ExecutorConfig } from "../config.ts";
import { CredentialStore } from "./services/CredentialStore.ts";
import { Daemon } from "./services/Daemon.ts";

const login = Command.make("login", {}, loginHandler).pipe(
  Command.withDescription("Pair this device with Rabi"),
  Command.provide(
    Layer.mergeAll(
      Browser.layer,
      ApiClient.layer,
      ExecutorConfig.layer,
      CredentialStore.layer,
      Daemon.layer,
    ),
  ),
);

const status = Command.make("status", {}, statusHandler).pipe(
  Command.withDescription("Show device credential and local daemon status"),
  Command.provide(Layer.mergeAll(Daemon.layer, CredentialStore.layer)),
);

const restart = Command.make("restart", {}, restartHandler).pipe(
  Command.withDescription("Restart the Rabi daemon"),
  Command.provide(Layer.mergeAll(Daemon.layer)),
);

const stop = Command.make("stop", {}, stopHandler).pipe(
  Command.withDescription("Stop the Rabi daemon"),
  Command.provide(Layer.mergeAll(Daemon.layer)),
);

const daemon = Command.make("daemon", {}, runDaemon).pipe(
  Command.withDescription("Run the Rabi daemon in the foreground"),
  Command.provide(Layer.mergeAll(ExecutorConfig.layer, CredentialStore.layer)),
);

const installation = (action: "install" | "uninstall") =>
  Command.make(action, {}, () =>
    Effect.gen(function* () {
      const { serverUrl } = yield* ExecutorConfig;
      const install = action === "install";
      if (
        install &&
        (!["http:", "https:"].includes(serverUrl.protocol) ||
          serverUrl.username ||
          serverUrl.password)
      ) {
        return yield* toCliError("请设置有效的 HTTP 或 HTTPS 服务地址")();
      }
      yield* Effect.tryPromise({
        try: () => configureService(serverUrl.origin, install),
        catch: toCliError(
          install
            ? "安装用户服务失败，请检查当前用户的服务管理权限"
            : "卸载用户服务失败，请检查服务状态",
        ),
      });
      yield* Console.log(
        install
          ? "已安装用户服务，登录系统后自动启动。未配对时请运行 rabi login"
          : "已卸载用户服务，保留设备凭据",
      );
    }),
  ).pipe(
    Command.withDescription(
      action === "install" ? "Install the user daemon" : "Remove the user daemon",
    ),
    Command.provide(ExecutorConfig.layer),
  );

export const rabi = Command.make("rabi").pipe(
  Command.withSubcommands([
    login,
    status,
    restart,
    stop,
    daemon,
    installation("install"),
    installation("uninstall"),
  ]),
);
