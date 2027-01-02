import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { DeviceId, executorConnectionPath } from "@rabi/contracts";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { ConnectionError, SqlError } from "effect/sql/SqlError";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { WebSocket } from "ws";
import { databaseFailure } from "../../src/db/errors.ts";
import { ExecutorConnectionWithoutDependencies } from "../../src/handlers/executorConnection.ts";
import { DeviceAuthService } from "../../src/services/DeviceAuth.ts";
import { DeviceConnections } from "../../src/services/DeviceConnections.ts";

it("数据库不可用时握手前返回 503，升级后提示重试并清理连接", async () => {
  const server = createServer();
  const deviceId = DeviceId.make(randomUUID());
  const unavailable = databaseFailure(
    new SqlError({ reason: new ConnectionError({ cause: new Error("offline") }) }),
  );
  let attempts = 0;
  const auth = Layer.succeed(DeviceAuthService)({
    authenticate: () => (++attempts === 2 ? Effect.succeed(deviceId) : unavailable),
  });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connections = yield* DeviceConnections.make;
        yield* Layer.build(
          HttpRouter.serve(ExecutorConnectionWithoutDependencies).pipe(
            Layer.provide([
              auth,
              Layer.succeed(DeviceConnections)(connections),
              NodeHttpServer.layer(() => server, { host: "127.0.0.1", port: 0 }),
            ]),
          ),
        );
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("未分配测试端口");
        const url = "http://127.0.0.1:" + address.port + executorConnectionPath;
        const headers = { authorization: "Bearer " + "a".repeat(64) };
        const response = yield* Effect.promise(() => fetch(url, { headers }));
        expect(response.status).toBe(503);
        expect(response.headers.has("www-authenticate")).toBe(false);
        const socket = new WebSocket(url, { headers });
        try {
          const [code] = yield* Effect.promise(() => once(socket, "close"));
          expect(code).toBe(1013);
          expect(yield* connections.isOnline(deviceId)).toBe(false);
        } finally {
          socket.terminate();
        }
      }),
    ),
  );
});
