import { Command } from "effect/cli";
import { CredentialStore, login as loginHandler } from "./login.ts";
import { status as statusHandler } from "./status.ts";
import { restart as restartHandler } from "./restart.ts";
import { stop as stopHandler } from "./stop.ts";

const login = Command.make("login", {}, loginHandler).pipe(
  Command.withDescription("Pair this device with Rabi"),
  Command.provide(CredentialStore.layer),
);

const status = Command.make("status", {}, statusHandler).pipe(
  Command.withDescription("Show device pairing, daemon, and connection status"),
);

const restart = Command.make("restart", {}, restartHandler).pipe(
  Command.withDescription("Restart the Rabi daemon"),
);

const stop = Command.make("stop", {}, stopHandler).pipe(
  Command.withDescription("Stop the Rabi daemon and keep device credentials"),
);

export const rabi = Command.make("rabi").pipe(
  Command.withSubcommands([login, status, restart, stop]),
);
