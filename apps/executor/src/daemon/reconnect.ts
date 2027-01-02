import type { InvalidDeviceCredential } from "@rabi/contracts";
import { Cause, Console, Data, Duration, Schedule, Effect } from "effect";

export class ConnectionFailed extends Data.TaggedError("ConnectionFailed")<{
  connected: boolean;
}> {}

export const reconnectPolicy = Schedule.fromStep(
  Effect.sync(() => {
    let seconds = 1;
    return (_now: number, error: ConnectionFailed | InvalidDeviceCredential) => {
      if (error._tag === "InvalidDeviceCredential") return Cause.done(0);
      const delay = error.connected ? 1 : seconds;
      seconds = Math.min(delay * 2, 30);
      return Console.warn(`连接中断，${delay} 秒后重试`).pipe(
        Effect.as<[number, Duration.Duration]>([delay, Duration.seconds(delay)]),
      );
    };
  }),
);
