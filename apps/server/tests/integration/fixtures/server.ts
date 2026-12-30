import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { text } from "node:stream/consumers";
import { Effect, Layer, Redacted } from "effect";
import { ServerConfig } from "../../../src/config.ts";
import { HttpServerLive } from "../../../src/index.ts";

const [serverArg, originArg] = process.argv.slice(2);
assert.ok(serverArg && originArg);
const origin = new URL(originArg);
const databaseUrl = Redacted.make(await text(process.stdin));

globalThis.fetch = async (input, options) => {
  const request = new Request(input, options);

  if (request.url === "https://github.com/login/oauth/access_token") {
    assert.equal(request.method, "POST");
    const form = new URLSearchParams(await request.text());
    assert.equal(form.get("grant_type"), "authorization_code");
    assert.equal(form.get("client_id"), "test-client");
    assert.equal(form.get("client_secret"), "test-secret");
    assert.equal(form.get("redirect_uri"), new URL("/api/user/auth/github/callback", origin).href);
    const verifier = form.get("code_verifier");
    assert.ok(verifier && /^[A-Za-z0-9_-]{43}$/.test(verifier));

    const code = form.get("code");
    if (code === "unavailable") return new Response(null, { status: 503 });
    assert.ok(code && /^\d+:[a-z-]+:[A-Za-z0-9_-]{43}$/.test(code));
    const [id, login, challenge] = code.split(":");
    assert.equal(createHash("sha256").update(verifier).digest("base64url"), challenge);
    return Response.json({ access_token: `${id}:${login}`, token_type: "bearer", scope: "" });
  }

  if (request.url === "https://api.github.com/user") {
    const auth = request.headers.get("authorization");
    assert.ok(auth !== null && auth.startsWith("Bearer "));
    const [id, login] = auth.slice("Bearer ".length).split(":");
    return Response.json({ id: Number(id), login });
  }

  throw new Error("Unexpected outbound request in the server integration tests");
};

const config = Layer.effect(
  ServerConfig,
  ServerConfig.make.pipe(
    Effect.map((defaults) => ({
      ...defaults,
      port: Number(new URL(serverArg).port),
      heartbeatIntervalMs: 250,
      databaseUrl,
      webAuth: { ...defaults.webAuth, origin },
    })),
  ),
);

NodeRuntime.runMain(Layer.launch(HttpServerLive.pipe(Layer.provide(config))));
