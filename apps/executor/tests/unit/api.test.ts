import { assert, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { ApiClient } from "@/api";
import { ExecutorConfig } from "@/config";

it.effect("校验设备凭据时漏传 token 会在发出请求前触发 defect", () =>
  Effect.gen(function* () {
    let requests = 0;
    const http = HttpClient.make((request) =>
      Effect.sync(() => {
        requests += 1;
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 503 }));
      }),
    );
    const api = yield* ApiClient.make.pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.provideService(ExecutorConfig, {
        hostname: "test-device",
        authRelativeUrl: "device/auth",
        serverUrl: new URL("https://rabi.example.test"),
        rabiHomeDir: "/unused",
        credentialRelativeFilePath: "credential.json",
      }),
    );

    // @ts-expect-error 模拟 JavaScript 调用方漏传必填 token。
    const exit = yield* Effect.exit(api.auth.check());

    assert.ok(Exit.isFailure(exit));
    assert.isTrue(Cause.hasDies(exit.cause));
    assert.isFalse(Cause.hasFails(exit.cause));
    assert.strictEqual(requests, 0);
  }),
);
