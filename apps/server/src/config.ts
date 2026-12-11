import { Config, Context, Duration, Effect, Layer, Redacted, Schema } from "effect";

export const databaseUrl = Redacted.make("postgres://rabi:rabi_dev@127.0.0.1:5432/rabi");
const webOrigin = new URL("http://localhost:3000");

export class ServerConfig extends Context.Service<ServerConfig>()("rabi/server/Config", {
  make: Effect.gen(function* () {
    const secureCookies = webOrigin.protocol === "https:";
    const localHttp =
      webOrigin.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(webOrigin.hostname);
    if (webOrigin.href !== `${webOrigin.origin}/` || (!secureCookies && !localHttp)) {
      return yield* Effect.die(new Error("Web origin must use HTTPS or loopback HTTP"));
    }

    const github = yield* Config.option(
      Config.all({
        clientId: Config.schema(Schema.NonEmptyString, "RABI_GITHUB_CLIENT_ID"),
        clientSecret: Config.schema(
          Schema.RedactedFromValue(Schema.NonEmptyString),
          "RABI_GITHUB_CLIENT_SECRET",
        ),
      }),
    );

    return {
      port: 3001,
      databaseUrl,
      pairingRateLimit: { limit: 10, window: Duration.seconds(60) },
      webAuth: { origin: webOrigin, github, secureCookies },
    };
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
