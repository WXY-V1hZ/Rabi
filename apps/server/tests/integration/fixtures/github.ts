import assert from "node:assert/strict";
import { createHash } from "node:crypto";

globalThis.fetch = async (input, options) => {
  const request = new Request(input, options);

  if (request.url === "https://github.com/login/oauth/access_token") {
    assert.equal(request.method, "POST");
    const form = new URLSearchParams(await request.text());
    assert.equal(form.get("grant_type"), "authorization_code");
    assert.equal(form.get("client_id"), "test-client");
    assert.equal(form.get("client_secret"), "test-secret");
    assert.equal(
      form.get("redirect_uri"),
      `${process.env.RABI_WEB_ORIGIN}/api/user/auth/github/callback`,
    );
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

  throw new Error("Unexpected outbound request in the Web authentication integration test");
};
