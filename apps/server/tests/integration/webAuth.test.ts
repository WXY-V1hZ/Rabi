import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createPool } from "drizzle-orm/postgres/client";
import { ConfigProvider, Effect, Layer } from "effect";
import { assert, beforeAll, describe, expect, it, vi } from "vitest";
import { ServerConfig } from "../../src/config.ts";
import { Db } from "../../src/db/index.ts";
import { OAuthProviderService } from "../../src/services/OAuthProvider/index.ts";
import { OAuthLoginError } from "../../src/services/OAuthProvider/provider.ts";
import { WebAuthService } from "../../src/services/WebAuth.ts";

const serverRoot = new URL("../../", import.meta.url);
const serverEntry = fileURLToPath(new URL("src/index.ts", serverRoot));
const githubFixture = new URL("./fixtures/github.ts", import.meta.url).href;
const authPath = "/api/user/auth";

async function openTestServer(onCleanup: (cleanup: () => Promise<void>) => void) {
  const dbUrl = new URL(
    process.env.RABI_TEST_DATABASE_URL ?? "postgres://rabi:rabi_dev@127.0.0.1:5432/rabi",
  );
  const admin = createPool(dbUrl.href);
  onCleanup(() => admin.end());

  const database = `rabi_web_auth_test_${randomBytes(8).toString("hex")}`;
  await admin.execute(`create database "${database}"`);
  onCleanup(async () => {
    await admin.execute(`drop database "${database}"`);
  });
  dbUrl.pathname = `/${database}`;

  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const address = socket.address();
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  assert.ok(address !== null && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const env = {
    ...process.env,
    NODE_ENV: "test",
    DATABASE_URL: dbUrl.href,
    RABI_SERVER_PORT: String(address.port),
    RABI_WEB_ORIGIN: origin,
    RABI_GITHUB_CLIENT_ID: "test-client",
    RABI_GITHUB_CLIENT_SECRET: "test-secret",
  };
  // Exercise database setup with production settings and no configured Web origin.
  await promisify(execFile)("pnpm", ["db:push", "--output", "json"], {
    cwd: serverRoot,
    env: {
      ...process.env,
      NODE_ENV: "production",
      DATABASE_URL: dbUrl.href,
      RABI_WEB_ORIGIN: undefined,
    },
  });

  const child = spawn(process.execPath, ["--import", githubFixture, serverEntry], { env });
  const closed = once(child, "close");
  onCleanup(async () => {
    child.kill();
    await closed;
  });
  let logs = "";
  child.stdout.on("data", (chunk: Buffer) => {
    logs += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    logs += chunk.toString();
  });

  const request = (path: string, init?: RequestInit) =>
    fetch(`${origin}${path}`, { redirect: "manual", ...init });
  try {
    await vi.waitFor(
      async () => {
        const response = await request(`${authPath}/account`);
        assert.equal(response.status, 401);
      },
      { timeout: 5_000 },
    );
  } catch (cause) {
    throw new Error(`Server did not start for the Web authentication tests\n${logs}`, { cause });
  }

  const db = createPool(dbUrl.href);
  onCleanup(() => db.end());
  return { origin, request, db, databaseUrl: dbUrl.href };
}

function cookieHeader(response: Response, namePrefix: string) {
  const header = response.headers.getSetCookie().find((value) => value.startsWith(namePrefix));
  assert.isDefined(header);
  return header;
}

function cookieValue(response: Response, namePrefix: string) {
  return cookieHeader(response, namePrefix).split(";", 1)[0];
}

function tokenDigest(cookie: string) {
  return createHash("sha256")
    .update(cookie.slice(cookie.indexOf("=") + 1))
    .digest("hex");
}

describe("Web 登录", () => {
  let server: Awaited<ReturnType<typeof openTestServer>>;

  beforeAll(async () => {
    const cleanup: Array<() => Promise<void>> = [];
    const close = async () => {
      for (const action of cleanup.toReversed()) await action();
    };
    try {
      server = await openTestServer((action) => cleanup.push(action));
      return close;
    } catch (error) {
      await close();
      throw error;
    }
  }, 15_000);

  const auth = (path: string, init?: RequestInit) => server.request(`${authPath}${path}`, init);

  async function begin(userCode?: string) {
    const query = userCode === undefined ? "" : `?userCode=${userCode}`;
    const response = await auth(`/github/login${query}`);
    expect(response.status).toBe(302);
    const location = response.headers.get("location");
    assert.isNotNull(location);
    const authorize = new URL(location);
    const state = authorize.searchParams.get("state");
    assert.isNotNull(state);
    return { response, authorize, state, cookie: cookieValue(response, "rabi-login-") };
  }

  type LoginAttempt = Awaited<ReturnType<typeof begin>>;

  function authorizationCode(attempt: LoginAttempt, identity: string) {
    const challenge = attempt.authorize.searchParams.get("code_challenge");
    assert.isNotNull(challenge);
    return new URLSearchParams({ code: `${identity}:${challenge}` });
  }

  function callback(attempt: LoginAttempt, query: URLSearchParams, cookie = attempt.cookie) {
    query.set("state", attempt.state);
    return auth(`/github/callback?${query.toString()}`, { headers: { cookie } });
  }

  async function signIn(code: string) {
    const attempt = await begin();
    const response = await callback(attempt, authorizationCode(attempt, code));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/");
    return cookieValue(response, "rabi-session=");
  }

  it("发起时设置十分钟的浏览器绑定并跳转到 GitHub PKCE 授权页", async () => {
    const { response, authorize } = await begin();
    expect(authorize.origin + authorize.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(authorize.searchParams.get("redirect_uri")).toBe(
      `${server.origin}${authPath}/github/callback`,
    );
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const cookie = cookieHeader(response, "rabi-login-");
    expect(cookie).toMatch(/(?:^|; )Max-Age=600(?:;|$)/i);
    expect(cookie).toMatch(/(?:^|; )HttpOnly(?:;|$)/i);
    expect(cookie).toMatch(/(?:^|; )SameSite=Lax(?:;|$)/i);
    expect((await auth("/github/login?userCode=invalid")).status).toBe(400);
  });

  it("只接受绑定浏览器的回调，同一登录尝试仅可消费一次", async () => {
    const attempt = await begin("ABCD1234");
    const returns = () => authorizationCode(attempt, "101:octocat");
    const foreign = await callback(attempt, returns(), "");
    expect(foreign.headers.get("location")).toBe("/?loginError=invalid_attempt");

    const responses = await Promise.all([
      callback(attempt, returns()),
      callback(attempt, returns()),
    ]);
    expect(responses.map((response) => response.headers.get("location"))).toEqual(
      expect.arrayContaining(["/?loginError=invalid_attempt", "/device/auth?userCode=ABCD1234"]),
    );
    const success = responses.find((response) =>
      response.headers.get("location")?.startsWith("/device/auth"),
    );
    assert.isDefined(success);
    expect(cookieHeader(success, "rabi-session=")).toMatch(/Max-Age=604800/i);
    expect(cookieHeader(success, "rabi-login-")).toMatch(/Max-Age=0/i);
  });

  it("其他提供方的回调不会消费登录尝试或恢复其中的配对短码", async () => {
    const attempt = await begin("ABCD1234");
    const result = await server.db.query(
      "update oauth_login_attempts set provider = 'test-provider' where state = $1 and provider = 'github' returning provider",
      [attempt.state],
      { mode: "object" },
    );
    expect(result.rows).toEqual([{ provider: "test-provider" }]);

    const response = await callback(attempt, authorizationCode(attempt, "109:octocat"));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/?loginError=invalid_attempt");
    expect(response.headers.getSetCookie()).toEqual([]);

    const remaining = await server.db.query(
      "select provider, pairing_user_code from oauth_login_attempts where state = $1",
      [attempt.state],
      { mode: "object" },
    );
    expect(remaining.rows).toEqual([{ provider: "test-provider", pairing_user_code: "ABCD1234" }]);
  });

  it.each([
    ["error=access_denied", "cancelled"],
    ["code=one&code=two", "invalid_attempt"],
    ["code=unavailable", "unavailable"],
  ])("回调 %s 返回设备确认页和 %s", async (query, loginError) => {
    const result = await callback(await begin("ABCD1234"), new URLSearchParams(query));
    expect(result.status).toBe(302);
    expect(result.headers.get("location")).toBe(
      `/device/auth?userCode=ABCD1234&loginError=${loginError}`,
    );
    expect(result.headers.getSetCookie().some((header) => header.startsWith("rabi-session="))).toBe(
      false,
    );
  });

  it("过期的登录尝试不能建立会话或恢复配对短码", async () => {
    const attempt = await begin("ABCD1234");
    await server.db.execute(
      "update oauth_login_attempts set expires_at = clock_timestamp() - interval '1 minute' where state = $1",
      [attempt.state],
    );

    const response = await callback(attempt, authorizationCode(attempt, "106:octocat"));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/?loginError=invalid_attempt");
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("同一个 GitHub 身份并发首次登录只建立一个账号，两个浏览器各获得一个会话", async () => {
    const sessions = await Promise.all([signIn("102:octocat"), signIn("102:octocat")]);
    expect(new Set(sessions).size).toBe(2);
    const result = await server.db.query(
      `select count(web_sessions.token_digest) = 2 as two_sessions,
              count(distinct users.id) = 1 as one_account
       from users left join web_sessions on web_sessions.user_id = users.id
       where users.provider = 'github' and users.provider_user_id = $1`,
      ["102"],
      { mode: "object" },
    );
    expect(result.rows).toEqual([{ two_sessions: true, one_account: true }]);
  });

  it("查询账号返回最新 GitHub 用户名，保持会话有效期", async () => {
    const cookie = await signIn("103:octocat");
    await signIn("103:renamed");
    const digest = tokenDigest(cookie);
    const initial = await server.db.query(
      `update web_sessions set expires_at = clock_timestamp() + interval '1 day'
       where token_digest = decode($1, 'hex') returning expires_at`,
      [digest],
      { mode: "object" },
    );
    expect(initial.rows).toHaveLength(1);

    const response = await auth("/account", { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ provider: "github", providerUsername: "renamed" });
    expect(response.headers.getSetCookie()).toEqual([]);
    const current = await server.db.query(
      "select expires_at from web_sessions where token_digest = decode($1, 'hex')",
      [digest],
      { mode: "object" },
    );
    expect(current.rows).toEqual(initial.rows);
  });

  it("主动续期更新会话有效期和 Cookie，并返回空 204", async () => {
    const cookie = await signIn("110:octocat");
    const digest = tokenDigest(cookie);
    await server.db.execute(
      "update web_sessions set expires_at = clock_timestamp() + interval '1 day' where token_digest = decode($1, 'hex')",
      [digest],
    );

    const response = await auth("/renew", { method: "POST", headers: { cookie } });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(cookieValue(response, "rabi-session=")).toBe(cookie);
    expect(cookieHeader(response, "rabi-session=")).toMatch(/Max-Age=604800/i);
    const result = await server.db.query(
      "select expires_at > clock_timestamp() + interval '6 days' as renewed from web_sessions where token_digest = decode($1, 'hex')",
      [digest],
      { mode: "object" },
    );
    expect(result.rows).toEqual([{ renewed: true }]);
  });

  it("续期请求缺少会话 Cookie 时返回空 401", async () => {
    const response = await auth("/renew", { method: "POST" });
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("");
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("不同提供方的相同用户 ID 对应不同账号，账号接口返回实际提供方", async () => {
    await signIn("108:octocat");

    const identity = {
      provider: "test-provider",
      providerUserId: "108",
      providerUsername: "test-user",
    };
    const providers = Layer.succeed(OAuthProviderService, {
      resolve: (provider) =>
        provider === identity.provider
          ? Effect.succeed({
              provider,
              beginLogin: () =>
                Effect.succeed({
                  authorizationUrl: new URL("https://provider.example.test/authorize"),
                  codeVerifier: "a".repeat(43),
                }),
              completeLogin: () => Effect.succeed(identity),
            })
          : Effect.fail(new OAuthLoginError({ reason: "unavailable" })),
    });
    const db = Db.layer.pipe(
      Layer.provide(ServerConfig.layer),
      Layer.provide(
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: { DATABASE_URL: server.databaseUrl } })),
      ),
    );
    const webAuth = WebAuthService.layerWithoutDependencies.pipe(Layer.provide([db, providers]));
    const token = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* WebAuthService;
        const provider = identity.provider;
        const redirectUri = `${server.origin}${authPath}/test-provider/callback`;
        const { state, browserNonce } = yield* service.beginLogin({ provider, redirectUri });
        const parameters = new URLSearchParams({ state, code: "test-code" });
        const { token } = yield* service.completeLogin({
          provider,
          redirectUri,
          state,
          browserNonce,
          parameters,
        });
        return token;
      }).pipe(Effect.provide(webAuth)),
    );

    const response = await auth("/account", { headers: { cookie: `rabi-session=${token}` } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      provider: identity.provider,
      providerUsername: identity.providerUsername,
    });
    const result = await server.db.query(
      "select count(*) = 2 as separate_accounts from users where provider_user_id = $1",
      [identity.providerUserId],
      { mode: "object" },
    );
    expect(result.rows).toEqual([{ separate_accounts: true }]);
  });

  it("退出只撤销当前会话，拒绝其他来源发起的退出，并可重复执行", async () => {
    const cookie = await signIn("104:octocat");
    const otherSession = await signIn("104:octocat");
    const foreign = await auth("/logout", {
      method: "POST",
      headers: { cookie, origin: "https://other.example" },
    });
    expect(foreign.status).toBe(403);
    expect((await auth("/account", { headers: { cookie } })).status).toBe(200);

    const response = await auth("/logout", {
      method: "POST",
      headers: { cookie, origin: server.origin },
    });
    expect(response.status).toBe(204);
    expect(cookieHeader(response, "rabi-session=")).toMatch(/Max-Age=0/i);
    expect((await auth("/account", { headers: { cookie } })).status).toBe(401);
    expect((await auth("/account", { headers: { cookie: otherSession } })).status).toBe(200);
    expect((await auth("/logout", { method: "POST", headers: { cookie } })).status).toBe(204);
  });

  it.each([
    ["GET", "/account"],
    ["POST", "/renew"],
  ])("%s %s 对已过期会话返回空 401，且不会续期", async (method, path) => {
    const cookie = await signIn("105:octocat");
    const digest = tokenDigest(cookie);
    await server.db.execute(
      "update web_sessions set expires_at = clock_timestamp() - interval '1 day' where token_digest = decode($1, 'hex')",
      [digest],
    );

    const response = await auth(path, { method, headers: { cookie } });
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("");
    expect(response.headers.getSetCookie()).toEqual([]);
    const result = await server.db.query(
      "select expires_at < clock_timestamp() as expired from web_sessions where token_digest = decode($1, 'hex')",
      [digest],
      { mode: "object" },
    );
    expect(result.rows).toEqual([{ expired: true }]);
  });

  it("设备配对使用 Web 会话中的 Rabi 账号批准", async () => {
    const cookie = await signIn("107:octocat");
    await server.db
      .execute(`insert into device_pairings (user_code, device_code_digest, device_name, expires_at)
      values ('TEST1234', decode(repeat('00', 32), 'hex'), 'Test device', clock_timestamp() + interval '5 minutes')`);

    const approve = (cookie: string) =>
      server.request("/api/user/device/approve", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ userCode: "TEST1234", deviceName: "Test device" }),
      });

    expect((await approve("")).status).toBe(401);
    expect((await approve(cookie)).status).toBe(204);
    const result = await server.db.query(
      `select users.provider_user_id from users
       join device_pairings on device_pairings.approved_user_id = users.id
       where device_pairings.user_code = 'TEST1234'`,
      [],
      { mode: "object" },
    );
    expect(result.rows).toEqual([{ provider_user_id: "107" }]);
  });
});
