import { Console, Effect } from "effect";
import { Daemon } from "./services/Daemon.ts";

export const stop = Effect.fn("executor.stop")(function* () {
  const daemon = yield* Daemon;
  yield* daemon.stop;
  yield* Console.log("daemon 已停止");
});
