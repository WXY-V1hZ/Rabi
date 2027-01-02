import { createServer } from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { RabiApi } from "@rabi/contracts";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { ServerConfig } from "./config.ts";
import { DeviceHandlers } from "./handlers/device.ts";
import { ExecutorAuthHandlers } from "./handlers/executorAuth.ts";
import { ExecutorConnection } from "./handlers/executorConnection.ts";
import { WebAuthHandlers } from "./handlers/webAuth.ts";
import { withHeartbeat } from "./http/heartbeat.ts";

const ApiRoutes = HttpApiBuilder.layer(RabiApi).pipe(
  Layer.provide([DeviceHandlers, ExecutorAuthHandlers, WebAuthHandlers]),
);

const NodeHttpServerLayer = Layer.unwrap(
  Effect.map(ServerConfig, ({ port, heartbeatIntervalMs }) =>
    NodeHttpServer.layer(createServer, {
      port,
      websocket: { maxPayload: 4 * 1024 * 1024, WebSocket: withHeartbeat(heartbeatIntervalMs) },
    }),
  ),
);

export const HttpServerLive = HttpRouter.serve(Layer.mergeAll(ApiRoutes, ExecutorConnection)).pipe(
  Layer.provide(NodeHttpServerLayer),
);

if (import.meta.main) {
  NodeRuntime.runMain(Layer.launch(HttpServerLive.pipe(Layer.provide(ServerConfig.layer))));
}
