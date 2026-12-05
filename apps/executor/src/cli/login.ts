import { Console, Effect, Redacted } from "effect";
import { ExecutorConfig } from "../config.ts";
import { ApiClient } from "../api.ts";

export const login = Effect.fn("executor.login")(function* () {
  const config = yield* ExecutorConfig;
  const api = yield* ApiClient;
  const pairing = yield* api.auth.pair({
    payload: {
      deviceName: "test",
    },
  });

  yield* Console.log(`Enter code ${pairing.userCode}`);
  yield* openBrowser(config.serverUrl.href);

  const token = yield* api.auth.token({ payload: { deviceCode: Redacted.make("test") } });
  if (token.status === "ok") {
    yield* requestDaemonStart;
  } else {
    yield* Console.log("test");
  }
});

const openBrowser = Effect.fnUntraced(function* (url: string) {
  yield* Console.log("openBrowser");
  yield* Console.log(url);
});

const requestDaemonStart = Effect.gen(function* () {
  yield* Console.log("requestDaemonStart");
});
