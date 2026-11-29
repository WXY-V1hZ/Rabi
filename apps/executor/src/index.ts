import { Command } from "effect/cli";
import { Effect, Layer } from "effect";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { FetchHttpClient } from "effect/http";
import { login } from "./cli/login.ts";
import { OAuthService } from "./services/OAuthService.ts";
import { RabiHttpClient } from "./services/RabiHttpClient.ts";

const rabiHttpClientLayer = RabiHttpClient.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
);
const oauthLayer = OAuthService.layer.pipe(Layer.provide(rabiHttpClientLayer));

const mainLayer = Layer.mergeAll(NodeServices.layer, oauthLayer);

const rabi = Command.make("rabi").pipe(
  Command.withDescription("Rabi 本地执行器"),
  Command.withSubcommands([login]),
);

const main = Command.run(rabi, {
  version: "0.1.0",
}).pipe(Effect.provide(mainLayer));

NodeRuntime.runMain(main);
