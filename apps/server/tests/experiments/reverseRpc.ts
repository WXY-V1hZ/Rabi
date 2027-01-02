import { IncomingMessage } from "node:http";
import {
  ExecutorRpcs,
  DirectoryError,
  connectionReplacedCode,
  credentialRevokedCode,
} from "@rabi/contracts";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { NetAddress } from "effect/net";
import { RpcSerialization, RpcServer } from "effect/rpc";
import { Socket, SocketServer } from "effect/socket";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";
import { withHeartbeat } from "../../src/http/heartbeat.ts";

import { TestClock } from "effect/testing";
import { makeExecutorClient } from "../../src/handlers/executorConnection.ts";
const server = new WebSocketServer({
  host: "127.0.0.1",
  port: 0,
  WebSocket: withHeartbeat(300),
  verifyClient: ({ req }: { req: IncomingMessage }) =>
    req.headers.authorization === "Bearer fixture",
});
await once(server, "listening");
const address = server.address();
assert(typeof address === "object" && address);
const url = "ws://127.0.0.1:" + address.port;
const attach = (ws: WebSocket) =>
  Socket.fromWebSocket(Effect.succeed(ws), { disableReconnects: true });

const connect = Effect.fnUntraced(function* (home: string) {
  const pair = yield* Effect.acquireRelease(
    Effect.promise(async () => {
      const accepted = once(server, "connection");
      const device = new WebSocket(url, { headers: { authorization: "Bearer fixture" } });
      const [[cloud, req]] = await Promise.all([accepted, once(device, "open")]);
      assert(cloud instanceof WebSocket);
      assert(req instanceof IncomingMessage && req.socket.remotePort);
      return { cloud, device, port: req.socket.remotePort };
    }),
    ({ device, cloud }) =>
      Effect.sync(() => {
        device.terminate();
        cloud.terminate();
      }),
  );
  const deviceSocket = yield* attach(pair.device);
  const serverSocket = yield* attach(pair.cloud);
  const started = yield* Deferred.make<void>();
  const stopped = yield* Deferred.make<void>();
  const adapter = SocketServer.SocketServer.of({
    address: NetAddress.inetAddressUnsafe(NetAddress.ipv4Loopback, pair.port),
    run: (handler) => handler(deviceSocket).pipe(Effect.orDie, Effect.andThen(Effect.never)),
  });
  const handlers = ExecutorRpcs.toLayer({
    Browse: ({ path }) =>
      path === "/wait"
        ? Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Effect.never),
            Effect.ensuring(Deferred.succeed(stopped, undefined)),
          )
        : path === "/denied"
          ? Effect.fail(new DirectoryError({ reason: "denied" }))
          : Effect.succeed({ path: path ?? home, parent: null, directories: [] }),
  });
  const responder = RpcServer.layer(ExecutorRpcs).pipe(
    Layer.provide(handlers),
    Layer.provide(RpcServer.layerProtocolSocketServer),
    Layer.provide(Layer.succeed(SocketServer.SocketServer)(adapter)),
    Layer.provide(RpcSerialization.layerJson),
  );
  yield* Layer.build(responder);
  const { client, ready } = yield* makeExecutorClient(serverSocket);
  assert(yield* ready);
  const writer = yield* serverSocket.writer;
  return {
    client,
    started,
    stopped,
    ...pair,
    close: (code: number) => writer.write(new Socket.CloseEvent(code)),
  };
});

try {
  const unauthorized = new WebSocket(url);
  const [error] = await once(unauthorized, "error");
  assert.match(error.message, /401/);
  await Effect.runPromise(
    Effect.gen(function* () {
      const first = yield* connect("/first");
      const frames: unknown[] = [];
      first.device.on("message", (data) => frames.push(data));
      yield* TestClock.adjust("1 minute");
      assert.equal((yield* first.client.Browse({ path: null })).path, "/first");
      assert.equal(frames.length, 1);
      const waiting = yield* Effect.forkChild(Effect.flip(first.client.Browse({ path: "/wait" })));
      yield* Deferred.await(first.started);
      assert.equal((yield* first.client.Browse({ path: null })).path, "/first");
      const denied = yield* Effect.flip(first.client.Browse({ path: "/denied" }));
      assert(denied instanceof DirectoryError && denied.reason === "denied");
      const second = yield* connect("/second");
      const closed = once(first.device, "close");
      yield* first.close(connectionReplacedCode);
      assert.equal((yield* Effect.promise(() => closed))[0], connectionReplacedCode);
      const failure = yield* Fiber.join(waiting);
      assert.equal(failure._tag, "RpcClientError");
      yield* Deferred.await(first.stopped);
      const ping = once(second.cloud, "pong");
      yield* Effect.promise(() => ping);
      const cancelled = yield* Effect.forkChild(second.client.Browse({ path: "/wait" }));
      yield* Deferred.await(second.started);
      yield* Fiber.interrupt(cancelled);
      yield* Deferred.await(second.stopped);
      assert.equal((yield* second.client.Browse({ path: null })).path, "/second");
      const revoked = once(second.device, "close");
      yield* second.close(credentialRevokedCode);
      assert.equal((yield* Effect.promise(() => revoked))[0], credentialRevokedCode);
      const third = yield* connect("/third");
      const interrupted = yield* Effect.forkChild(
        Effect.flip(third.client.Browse({ path: "/wait" })),
      );
      yield* Deferred.await(third.started);
      third.cloud.terminate();
      assert.equal((yield* Fiber.join(interrupted))._tag, "RpcClientError");
      yield* Deferred.await(third.stopped);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.timeout("5 seconds")),
  );
  console.log("反向 RPC 验证通过");
} finally {
  for (const socket of server.clients) socket.terminate();
  server.close();
}
