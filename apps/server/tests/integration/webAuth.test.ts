import { createHash, randomUUID } from "node:crypto";
import { assert, beforeAll, describe, expect, it } from "vitest";
import { openTestServer } from "../helpers/server.ts";

const authPath = "/api/user/auth";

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

it("未配置 GitHub 凭据时，登录返回 503 且不创建登录尝试", async ({ onTestFinished }) => {
  const cleanup: Array<() => Promise<void>> = [];
  onTestFinished(async () => {
    for (const action of cleanup.toReversed()) await action();
  });
  const server = await openTestServer((action) => cleanup.push(action), {
    githubConfigured: false,
  });

  const response = await server.request(`${authPath}/github/login`);
  expect(response.status).toBe(503);
  expect(await response.text()).toBe("");
  expect(response.headers.getSetCookie()).toEqual([]);
  const attempts = await server.db.query("select state from oauth_login_attempts", [], {
    mode: "object",
  });
  expect(attempts.rows).toEqual([]);
}, 15_000);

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

  async function begin(redirect?: string) {
    const query = redirect === undefined ? "" : `?redirect=${encodeURIComponent(redirect)}`;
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
  });

  it.each([
    "https://example.org",
    "//example.org",
    "/\\example.org",
    "/..//example.org",
    "/\n/example.org",
    "device/auth",
  ])("拒绝非法回跳地址 %j", async (target) => {
    expect((await auth(`/github/login?redirect=${encodeURIComponent(target)}`)).status).toBe(400);
  });

  it.each(["/device/auth", "/device/auth?userCode=ABCD1234&tab=1#device"])(
    "登录后恢复站内地址 %s",
    async (target) => {
      const attempt = await begin(target);
      const result = await callback(attempt, authorizationCode(attempt, "105:octocat"));
      expect(result.headers.get("location")).toBe(target);
    },
  );

  it("回跳地址中的中文按 URL 编码返回", async () => {
    const attempt = await begin("/device/auth?name=测试");
    const result = await callback(attempt, authorizationCode(attempt, "108:octocat"));
    expect(result.headers.get("location")).toBe("/device/auth?name=%E6%B5%8B%E8%AF%95");
  });

  it("只接受绑定浏览器的回调，同一登录尝试仅可消费一次", async () => {
    const attempt = await begin("/device/auth?userCode=ABCD1234");
    const returns = () => authorizationCode(attempt, "101:octocat");
    const foreign = await callback(attempt, returns(), "");
    expect(foreign.headers.get("location")).toBe("/login?loginError=invalid_attempt");

    const responses = await Promise.all([
      callback(attempt, returns()),
      callback(attempt, returns()),
    ]);
    expect(responses.map((response) => response.headers.get("location"))).toEqual(
      expect.arrayContaining([
        "/login?loginError=invalid_attempt",
        "/device/auth?userCode=ABCD1234",
      ]),
    );
    const success = responses.find((response) =>
      response.headers.get("location")?.startsWith("/device/auth"),
    );
    assert.isDefined(success);
    expect(cookieHeader(success, "rabi-session=")).toMatch(/Max-Age=604800/i);
    expect(cookieHeader(success, "rabi-login-")).toMatch(/Max-Age=0/i);
  });

  it.each(["缺失", "重复"])("state %s 时拒绝回调，保留原登录尝试供正确回调使用", async (kind) => {
    const attempt = await begin("/device/auth");
    const params = authorizationCode(attempt, "111:octocat");
    if (kind === "重复") {
      params.append("state", attempt.state);
      params.append("state", attempt.state);
    }
    const rejected = await auth("/github/callback?" + params, {
      headers: { cookie: attempt.cookie },
    });
    expect(rejected.status).toBe(302);
    expect(rejected.headers.get("location")).toBe("/login?loginError=invalid_attempt");
    expect(rejected.headers.getSetCookie()).toEqual([]);
    const success = await callback(attempt, authorizationCode(attempt, "111:octocat"));
    expect(success.headers.get("location")).toBe("/device/auth");
    expect(cookieHeader(success, "rabi-session=")).toBeDefined();
  });

  it("其他提供方的回调不会消费登录尝试或恢复其中的回跳地址", async () => {
    const attempt = await begin("/device/auth?userCode=ABCD1234");
    const result = await server.db.query(
      "update oauth_login_attempts set provider = 'test-provider' where state = $1 and provider = 'github' returning provider",
      [attempt.state],
      { mode: "object" },
    );
    expect(result.rows).toEqual([{ provider: "test-provider" }]);

    const response = await callback(attempt, authorizationCode(attempt, "109:octocat"));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login?loginError=invalid_attempt");
    expect(response.headers.getSetCookie()).toEqual([]);

    const remaining = await server.db.query(
      "select provider, redirect from oauth_login_attempts where state = $1",
      [attempt.state],
      { mode: "object" },
    );
    expect(remaining.rows).toEqual([
      { provider: "test-provider", redirect: "/device/auth?userCode=ABCD1234" },
    ]);
  });

  it.each([
    ["error=access_denied", "cancelled"],
    ["", "invalid_attempt"],
    ["code=", "invalid_attempt"],
    ["code=one&error=access_denied", "invalid_attempt"],
    ["error=access_denied&error=access_denied", "invalid_attempt"],
    [
      "code=one&iss=https://github.com/login/oauth&iss=https://github.com/login/oauth",
      "invalid_attempt",
    ],
    ["code=one&code=two", "invalid_attempt"],
    ["code=one&iss=https://github.com", "invalid_attempt"],
    ["code=unavailable", "unavailable"],
  ])("回调 %s 返回登录页和 %s", async (query, loginError) => {
    const result = await callback(
      await begin("/device/auth?userCode=ABCD1234"),
      new URLSearchParams(query),
    );
    expect(result.status).toBe(302);
    expect(result.headers.get("location")).toBe(
      `/login?loginError=${loginError}&redirect=%2Fdevice%2Fauth%3FuserCode%3DABCD1234`,
    );
    expect(result.headers.getSetCookie().some((header) => header.startsWith("rabi-session="))).toBe(
      false,
    );
  });

  it("过期的登录尝试不能建立会话或恢复回跳地址", async () => {
    const attempt = await begin("/device/auth?userCode=ABCD1234");
    await server.db.execute(
      "update oauth_login_attempts set expires_at = clock_timestamp() - interval '1 minute' where state = $1",
      [attempt.state],
    );

    const response = await callback(attempt, authorizationCode(attempt, "106:octocat"));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login?loginError=invalid_attempt");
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

  it("未满 24 小时查询账号返回最新 GitHub 用户名，保持会话有效期", async () => {
    const cookie = await signIn("103:octocat");
    await signIn("103:renamed");
    const digest = tokenDigest(cookie);
    const initial = await server.db.query(
      `update web_sessions set expires_at = clock_timestamp() + interval '6 days 1 minute'
       where token_digest = decode($1, 'hex') returning expires_at`,
      [digest],
      { mode: "object" },
    );
    expect(initial.rows).toHaveLength(1);

    const response = await auth("/account", { headers: { cookie } });
    expect(response.status).toBe(200);
    const session = await server.db.query(
      "select user_id from web_sessions where token_digest = decode($1, 'hex')",
      [tokenDigest(cookie)],
      { mode: "object" },
    );
    const account = (await response.json()) as { userId: unknown };
    expect(account.userId).toEqual(expect.any(String));
    expect(session.rows).toEqual([{ user_id: account.userId }]);
    expect(account).toStrictEqual({
      userId: account.userId,
      provider: "github",
      providerUsername: "renamed",
    });
    expect(response.headers.getSetCookie()).toEqual([]);
    const current = await server.db.query(
      "select expires_at from web_sessions where token_digest = decode($1, 'hex')",
      [digest],
      { mode: "object" },
    );
    expect(current.rows).toEqual(initial.rows);
  });

  it("满 24 小时并发查询账号只续期一次，同步更新 Cookie", async () => {
    const cookie = await signIn("110:octocat");
    const digest = tokenDigest(cookie);
    await server.db.execute(
      "update web_sessions set expires_at = clock_timestamp() + interval '6 days' where token_digest = decode($1, 'hex')",
      [digest],
    );

    const query = () => auth("/account", { headers: { cookie } });
    const responses = await Promise.all([query(), query()]);
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toMatchObject({ providerUsername: "octocat" });
    }
    const renewed = responses.filter((response) => response.headers.getSetCookie().length > 0);
    expect(renewed).toHaveLength(1);
    expect(cookieValue(renewed[0]!, "rabi-session=")).toBe(cookie);
    expect(cookieHeader(renewed[0]!, "rabi-session=")).toMatch(/Max-Age=604800/i);
    expect((await query()).headers.getSetCookie()).toEqual([]);
    const result = await server.db.query(
      "select expires_at between clock_timestamp() + interval '6 days 23 hours 59 minutes' and clock_timestamp() + interval '7 days' as renewed from web_sessions where token_digest = decode($1, 'hex')",
      [digest],
      { mode: "object" },
    );
    expect(result.rows).toEqual([{ renewed: true }]);
  });

  it("不同提供方的相同用户 ID 对应不同账号，账号接口返回实际提供方", async () => {
    await server.db.execute(
      "insert into users (id, provider, provider_user_id, provider_username) values ($1, $2, $3, $4)",
      [randomUUID(), "test-provider", "108", "test-user"],
    );
    const cookie = await signIn("108:octocat");

    const response = await auth("/account", { headers: { cookie } });
    expect(response.status).toBe(200);
    const session = await server.db.query(
      "select user_id from web_sessions where token_digest = decode($1, 'hex')",
      [tokenDigest(cookie)],
      { mode: "object" },
    );
    const account = (await response.json()) as { userId: unknown };
    expect(account.userId).toEqual(expect.any(String));
    expect(session.rows).toEqual([{ user_id: account.userId }]);
    expect(account).toStrictEqual({
      userId: account.userId,
      provider: "github",
      providerUsername: "octocat",
    });
    const result = await server.db.query(
      "select provider, provider_username from users where provider_user_id = $1",
      ["108"],
      { mode: "object" },
    );
    expect(result.rows).toHaveLength(2);
    expect(result.rows).toEqual(
      expect.arrayContaining([
        { provider: "github", provider_username: "octocat" },
        { provider: "test-provider", provider_username: "test-user" },
      ]),
    );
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

  it("查询已过期会话返回空 401，且不会续期", async () => {
    const cookie = await signIn("105:octocat");
    const digest = tokenDigest(cookie);
    await server.db.execute(
      "update web_sessions set expires_at = clock_timestamp() - interval '1 day' where token_digest = decode($1, 'hex')",
      [digest],
    );

    const response = await auth("/account", { headers: { cookie } });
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

    const accountResponse = await auth("/account", { headers: { cookie } });
    expect(accountResponse.status).toBe(200);
    const { userId } = (await accountResponse.json()) as { userId: string };
    const approve = (cookie: string) =>
      server.request("/api/user/device/approve", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          userCode: "TEST1234",
          deviceName: "Test device",
          expectedUserId: userId,
        }),
      });

    expect((await approve("")).status).toBe(401);
    await server.db.execute(
      "update web_sessions set expires_at = clock_timestamp() + interval '1 day' where token_digest = decode($1, 'hex')",
      [tokenDigest(cookie)],
    );
    const approved = await approve(cookie);
    expect(approved.status).toBe(204);
    expect(approved.headers.getSetCookie()).toEqual([]);
    expect(cookieValue(await auth("/account", { headers: { cookie } }), "rabi-session=")).toBe(
      cookie,
    );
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
