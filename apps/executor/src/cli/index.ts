import { Command } from "effect/cli";
import { login as loginHandler } from "./login.ts";
import { status as statusHandler } from "./status.ts";
import { restart as restartHandler } from "./restart.ts";
import { stop as stopHandler } from "./stop.ts";
import { Browser } from "./services/Browser.ts";
import { Layer } from "effect";
import { ApiClient } from "../api.ts";
import { ExecutorConfig } from "../config.ts";
import { CredentialStore } from "./services/CredentialStore.ts";
import { Daemon } from "./services/Daemon.ts";

const login = Command.make("login", {}, loginHandler).pipe(
  Command.withDescription("Pair this device with Rabi"),
  Command.provide(
    Layer.mergeAll(
      Browser.layer,
      ApiClient.layer,
      ExecutorConfig.layer,
      CredentialStore.layer,
      Daemon.layer,
    ),
  ),
);

const status = Command.make("status", {}, statusHandler).pipe(
  Command.withDescription("Show device pairing, daemon, and connection status"),
  Command.provide(Layer.mergeAll(Daemon.layer, CredentialStore.layer)),
);

const restart = Command.make("restart", {}, restartHandler).pipe(
  Command.withDescription("Restart the Rabi daemon"),
  Command.provide(Layer.mergeAll(Daemon.layer)),
);

const stop = Command.make("stop", {}, stopHandler).pipe(
  Command.withDescription("Stop the Rabi daemon"),
  Command.provide(Layer.mergeAll(Daemon.layer)),
);

export const rabi = Command.make("rabi").pipe(
  Command.withSubcommands([login, status, restart, stop]),
);
