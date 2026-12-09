import { Config, Context, Duration, Layer, Redacted, Schema } from "effect";

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

export class ServerConfig extends Context.Service<ServerConfig>()("rabi/server/Config", {
  make: Config.all({
    port: Config.Port("RABI_SERVER_PORT").pipe(Config.withDefault(3000)),
    databaseUrl: Config.Redacted("DATABASE_URL").pipe(
      Config.withDefault(Redacted.make("postgres://rabi:rabi_dev@127.0.0.1:5432/rabi")),
    ),
    pairingRateLimit: Config.all({
      limit: Config.schema(PositiveInt, "RABI_PAIRING_RATE_LIMIT").pipe(Config.withDefault(10)),
      window: Config.schema(PositiveInt, "RABI_PAIRING_RATE_WINDOW_SECONDS").pipe(
        Config.withDefault(60),
        Config.map(Duration.seconds),
      ),
    }),
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
