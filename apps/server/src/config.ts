import { Config, Context, Duration, Effect, Layer, Redacted, Schema } from "effect";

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

export class WebAuthConfig extends Context.Service<WebAuthConfig>()("rabi/server/WebAuthConfig", {
  make: Config.all({
    origin: Config.URL("RABI_WEB_ORIGIN").pipe(
      Config.withDefault(new URL("http://localhost:3000")),
    ),
    environment: Config.String("NODE_ENV").pipe(Config.withDefault("development")),
    github: Config.option(
      Config.all({
        clientId: Config.schema(Schema.NonEmptyString, "RABI_GITHUB_CLIENT_ID"),
        clientSecret: Config.schema(
          Schema.RedactedFromValue(Schema.NonEmptyString),
          "RABI_GITHUB_CLIENT_SECRET",
        ),
      }),
    ),
  }).pipe(
    Effect.flatMap(({ origin, environment, github }) => {
      const secureCookies = origin.protocol === "https:";
      const localHttp =
        environment !== "production" &&
        origin.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
      if (origin.href !== `${origin.origin}/` || (!secureCookies && !localHttp)) {
        return Effect.die(
          new Error(
            "RABI_WEB_ORIGIN must be an HTTPS origin (HTTP is allowed for local development)",
          ),
        );
      }
      return Effect.succeed({ origin, github, secureCookies });
    }),
  ),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
