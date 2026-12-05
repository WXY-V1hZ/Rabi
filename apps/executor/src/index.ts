import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, Layer } from "effect";
import { Command } from "effect/cli";
import { rabi } from "./cli/index.ts";
import { ApiClient } from "./api.ts";
import { ExecutorConfig } from "./config.ts";

const MainLive = Layer.mergeAll(NodeServices.layer, ApiClient.layer, ExecutorConfig.layer);

rabi.pipe(Command.run({ version: "0.0.0" }), Effect.provide(MainLive), NodeRuntime.runMain);
