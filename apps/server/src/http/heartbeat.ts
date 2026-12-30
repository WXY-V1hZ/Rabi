import { WebSocket } from "ws";

export const withHeartbeat = (intervalMs: number): typeof WebSocket =>
  class extends WebSocket {
    constructor(...args: unknown[]) {
      super(...(args as ConstructorParameters<typeof WebSocket>));
      this.once("open", () => {
        let sequence = 0;
        let pending: string | undefined;
        this.on("pong", (data: Buffer) => {
          if (data.toString() === pending) pending = undefined;
        });
        const timer = setInterval(() => {
          if (this.readyState !== WebSocket.OPEN) return;
          if (pending !== undefined) return this.terminate();
          pending = String(++sequence);
          this.ping(pending);
        }, intervalMs);
        this.once("close", () => clearInterval(timer));
      });
    }
  };
