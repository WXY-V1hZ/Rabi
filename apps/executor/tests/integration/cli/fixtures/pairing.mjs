import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";

const { serverUrl, pairing, credentials, requestLog, blockCredentialSave } = JSON.parse(
  readFileSync(process.env.RABI_TEST_PAIRING_FIXTURE, "utf8"),
);

// Exercise manual confirmation when the default browser is unavailable.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== "open") return nextResolve(specifier, context);
    const source = 'export default async () => { throw new Error("Browser unavailable"); };';
    return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` };
  },
});

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  appendFileSync(
    requestLog,
    JSON.stringify({
      method: request.method,
      url: request.url,
      body: request.body === null ? undefined : await request.json(),
      authorization: request.headers.get("Authorization") ?? undefined,
    }) + "\n",
  );
  switch (request.url) {
    case `${serverUrl}/api/executor/auth/pair`:
      return Response.json(pairing, { status: 201 });
    case `${serverUrl}/api/executor/auth/token`:
      if (blockCredentialSave) {
        mkdirSync(process.env.RABI_TEST_CREDENTIAL_PATH, { recursive: true });
      }
      return Response.json({ status: "ok", ...credentials });
    case `${serverUrl}/api/executor/auth/check`:
      return Response.json({ deviceId: credentials.deviceId, userId: credentials.userId });
    default:
      throw new Error(`Unexpected request to ${request.url}`);
  }
};
