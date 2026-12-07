import { Console, Effect } from "effect";
import { Daemon } from "./services/Daemon.ts";

export const restart = Effect.fn("executor.restart")(function* () {
  const daemon = yield* Daemon;
  yield* daemon.restart;
  yield* Console.log("daemon 重启完成");
});
