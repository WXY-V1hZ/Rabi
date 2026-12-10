import { createServer } from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { RabiApi } from "@rabi/contracts";
import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { RateLimiter } from "effect/persistence";
import { ServerConfig, WebAuthConfig } from "./config.ts";
import { Db } from "./db/index.ts";
import { DeviceHandlers } from "./handlers/device.ts";
import { ExecutorAuthHandlers } from "./handlers/executorAuth.ts";
import { WebAuthHandlers } from "./handlers/webAuth.ts";
import { WebPairingRateLimitLayer, WebSessionAuthLayer } from "./midwares.ts";

const ApiRoutes = HttpApiBuilder.layer(RabiApi).pipe(
  Layer.provide([DeviceHandlers, ExecutorAuthHandlers, WebAuthHandlers]),
  Layer.provide([WebSessionAuthLayer, WebPairingRateLimitLayer]),
  Layer.provide(RateLimiter.layer.pipe(Layer.provide(RateLimiter.layerStoreMemory))),
  HttpRouter.provideRequest(Layer.mergeAll(Db.layer, WebAuthConfig.layer, FetchHttpClient.layer)),
  Layer.provide([Db.layer, WebAuthConfig.layer]),
);

const NodeHttpServerLayer = Layer.unwrap(
  Effect.map(ServerConfig, ({ port }) => NodeHttpServer.layer(createServer, { port })),
);

const HttpServerLive = HttpRouter.serve(ApiRoutes).pipe(
  Layer.provide(NodeHttpServerLayer),
  Layer.provide(ServerConfig.layer),
);

NodeRuntime.runMain(Layer.launch(HttpServerLive));
