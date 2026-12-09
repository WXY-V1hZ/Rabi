import { PgClient } from "@effect/sql-pg";
import { makeWithDefaults } from "drizzle-orm/effect-postgres";
import { Context, Effect, Layer } from "effect";
import { ServerConfig } from "../config.ts";

const PgClientLayer = PgClient.layerFrom(
  Effect.flatMap(ServerConfig, ({ databaseUrl }) => PgClient.make({ url: databaseUrl })),
);

export class Db extends Context.Service<Db>()("rabi/server/Db", {
  make: makeWithDefaults(),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(PgClientLayer));
}
