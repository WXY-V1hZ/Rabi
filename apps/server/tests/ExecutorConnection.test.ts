import { NodeHttpServer, NodeWS } from "@effect/platform-node";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { NetAddress } from "effect/net";
import { once } from "node:events";
import { createServer } from "node:http";
import {
  ExecutorHeartbeat,
  executorConnectionPath,
  executorConnectionReplaced,
  executorIdHeader,
} from "protocol";
import { expect, test, vi } from "vitest";
import { ExecutorConnectionHandlers } from "../src/handlers/executorConnection.ts";
import { ExecutorConnectionAuth } from "../src/services/ExecutorConnectionAuth.ts";
import { ExecutorConnections } from "../src/services/ExecutorConnections.ts";

const executorId = "60ac6bfe-47b7-4a74-9659-b9d7bb057706";
const decodeHeartbeat = Schema.decodeUnknownSync(ExecutorHeartbeat);
const encodeHeartbeat = Schema.encodeSync(ExecutorHeartbeat);

test("已认证连接支持同身份接管并检测无关闭通知的失联", async () => {
  const connectionsLayer = ExecutorConnections.layer({
    pingInterval: 50,
    pongTimeout: 250,
  });
  const auth = { authenticate: vi.fn(() => Effect.void) };
  const routes = ExecutorConnectionHandlers.pipe(
    Layer.provide(Layer.succeed(ExecutorConnectionAuth, auth)),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true }));
      const { address } = yield* HttpServer.HttpServer;
      if (!NetAddress.isInetAddress(address))
        throw new Error("需要 TCP 测试地址");
      const url = `ws://127.0.0.1:${address.port}${executorConnectionPath}`;
      const connections = yield* ExecutorConnections;
      const runPromise = Effect.runPromiseWith(yield* Effect.context());
      const isOnline = () => runPromise(connections.isOnline(executorId));

      yield* Effect.promise(async () => {
        const sockets: NodeWS.WebSocket[] = [];
        const open = (respond: boolean) => {
          const socket = new NodeWS.WebSocket(url, {
            headers: {
              [executorIdHeader]: executorId,
              authorization: "Bearer test-token",
            },
          });
          sockets.push(socket);
          socket.on("message", (data) => {
            const { sequence } = decodeHeartbeat(data.toString());
            socket.send(
              encodeHeartbeat({
                type: "pong",
                sequence: respond ? sequence : sequence + 1,
              }),
            );
          });
          return socket;
        };

        try {
          const anonymous = new NodeWS.WebSocket(url);
          sockets.push(anonymous);
          await expect(once(anonymous, "open")).rejects.toThrow("401");
          expect(auth.authenticate).not.toHaveBeenCalled();
          expect(await isOnline()).toBe(false);

          const first = open(true);
          await once(first, "open");
          await vi.waitFor(async () => expect(await isOnline()).toBe(true));
          const replaced = once(first, "close");
          const second = open(true);
          await once(second, "open");
          expect((await replaced)[0]).toBe(executorConnectionReplaced);
          expect(await isOnline()).toBe(true);
          expect(auth.authenticate).toHaveBeenCalledTimes(2);

          const closed = once(second, "close");
          second.close();
          await closed;
          await vi.waitFor(async () => expect(await isOnline()).toBe(false));

          const silent = open(false);
          const timedOut = once(silent, "close");
          await once(silent, "open");
          await vi.waitFor(async () => expect(await isOnline()).toBe(true));
          expect((await timedOut)[0]).toBe(1001);
          await vi.waitFor(async () => expect(await isOnline()).toBe(false));
        } finally {
          for (const socket of sockets) socket.terminate();
        }
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          connectionsLayer,
          NodeHttpServer.layer(createServer, { host: "127.0.0.1", port: 0 }),
        ),
      ),
    ),
  );
});
