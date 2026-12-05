import { Context, Effect, Layer, Schema } from "effect";
import open from "open";

export class BrowserOpenError extends Schema.TaggedError<BrowserOpenError>()("BrowserOpenError", {
  message: Schema.String,
}) {}

export class Browser extends Context.Service<Browser>()("rabi/executor/Browser", {
  make: Effect.succeed({
    open: (url: URL) =>
      Effect.gen(function* () {
        if (url.protocol !== "http:" && url.protocol !== "https:") {
          return yield* Effect.fail(
            new BrowserOpenError({
              message: `Unsupported URL protocol: ${url.protocol}`,
            }),
          );
        }
        yield* Effect.tryPromise({
          try: async () => await open(url.href),
          catch: (e) => new BrowserOpenError({ message: String(e) }),
        });
      }),
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
