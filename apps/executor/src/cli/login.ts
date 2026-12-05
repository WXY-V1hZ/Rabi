import { Console, Context, Effect, Layer } from "effect";

interface Pairing {
  readonly verificationUrl: string;
  readonly userCode: string;
  readonly deviceCode: string;
  readonly interval: number;
}

interface Credential {
  readonly accessToken: string;
}

export const login = Effect.fn("executor.login")(function* () {
  const pairing = yield* beginPairing();

  yield* Console.log(`Open ${pairing.verificationUrl}`);
  yield* Console.log(`Enter code ${pairing.userCode}`);
  yield* openBrowser(pairing.verificationUrl);

  const credential = yield* pollUntilApproved(pairing);
  const store = yield* CredentialStore;
  yield* store.save(credential);

  yield* requestDaemonStart;
});

const beginPairing = Effect.fnUntraced(function* () {
  yield* Console.log("beginPairing");
  const pairing: Pairing = {
    verificationUrl: "https://example.com/device",
    userCode: "ABCD-1234",
    deviceCode: "device-123",
    interval: 5,
  };
  return pairing;
});

const openBrowser = Effect.fnUntraced(function* (url: string) {
  yield* Console.log("openBrowser");
  yield* Console.log(url);
});

const pollUntilApproved = Effect.fnUntraced(function* (pairing: Pairing) {
  yield* Console.log("pollUntilApproved");
  yield* Console.log(pairing);
  const credentials: Credential = {
    accessToken: "access-token-123",
  };
  return credentials;
});

const requestDaemonStart = Effect.gen(function* () {
  yield* Console.log("requestDaemonStart");
});

export class CredentialStore extends Context.Service<
  CredentialStore,
  {
    save: (credential: Credential) => Effect.Effect<void>;
  }
>()("executor/CredentialStore") {
  static readonly layer = Layer.succeed(this, {
    save: Effect.fnUntraced(function* (credential) {
      yield* Console.log("saving credential");
      yield* Console.log(credential);
    }),
  });
}
