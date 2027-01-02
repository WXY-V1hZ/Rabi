import { CheckResponse, PairResponse, TokenResponse } from "@rabi/contracts";
import { Redacted, Schema } from "effect";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { WebSocket } from "ws";
import { get } from "node:http";
import { beforeAll, describe, expect, it } from "vitest";
import { openTestServer } from "../helpers/server.ts";

const executorAuthPath = "/api/executor/auth";
const userDevicePath = "/api/user/device";
const decodePairResponse = Schema.decodeUnknownSync(PairResponse);
const decodeTokenResponse = Schema.decodeUnknownSync(TokenResponse);
const decodeCheckResponse = Schema.decodeUnknownSync(CheckResponse);

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function secretDigest(hex: string) {
  return createHash("sha256").update(Buffer.from(hex, "hex")).digest("hex");
}

describe("设备配对与设备凭据", () => {
  let server: Awaited<ReturnType<typeof openTestServer>>;

  beforeAll(async () => {
    const cleanup: Array<() => Promise<void>> = [];
    const close = async () => {
      for (const action of cleanup.toReversed()) await action();
    };
    try {
      server = await openTestServer((action) => cleanup.push(action), {
        githubConfigured: false,
      });
      return close;
    } catch (error) {
      await close();
      throw error;
    }
  }, 15_000);

  function postJson(path: string, body: unknown, headers: Record<string, string> = {}) {
    return server.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  async function createWebUser() {
    const userId = randomUUID();
    const token = randomBytes(32).toString("base64url");
    await server.db.execute(
      "insert into users (id, provider, provider_user_id, provider_username) values ($1, 'github', $2, 'octocat')",
      [userId, randomUUID()],
    );
    await server.db.execute(
      "insert into web_sessions (token_digest, user_id, expires_at) values (decode($1, 'hex'), $2, clock_timestamp() + interval '1 day')",
      [digest(token), userId],
    );
    return { userId, cookie: `rabi-session=${token}` };
  }

  async function beginPairing(deviceName = "studio") {
    const response = await postJson(`${executorAuthPath}/pair`, { deviceName });
    expect(response.status).toBe(201);
    return decodePairResponse(await response.json());
  }

  function preview(userCode: string, cookie?: string) {
    return postJson(
      `${userDevicePath}/preview`,
      { userCode },
      cookie === undefined ? {} : { cookie },
    );
  }

  function approve(userCode: string, deviceName: string, user: { cookie: string; userId: string }) {
    return postJson(
      `${userDevicePath}/approve`,
      { userCode, deviceName, expectedUserId: user.userId },
      { cookie: user.cookie },
    );
  }

  function redeem(deviceCode: string) {
    return postJson(`${executorAuthPath}/token`, { deviceCode });
  }

  async function redeemCredentials(deviceCode: string) {
    const response = await redeem(deviceCode);
    expect(response.status).toBe(200);
    const body = decodeTokenResponse(await response.json());
    if (body.status !== "ok") throw new Error("Expected a successful token response");
    return body;
  }

  function check(accessToken: string) {
    return server.request(`${executorAuthPath}/check`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
  }

  it("发起配对返回短码、兑换码和有效期，并保存去除首尾空白的设备名与原始字节摘要", async () => {
    const pairing = await beginPairing("  studio  ");
    const deviceCode = Redacted.value(pairing.deviceCode);
    expect(pairing.userCode).toMatch(/^[A-Z0-9]{8}$/);
    expect(deviceCode).toMatch(/^[0-9a-f]{64}$/);
    expect(pairing.expiresInSeconds).toBe(600);
    expect(pairing.pollIntervalSeconds).toBe(5);

    const result = await server.db.query(
      `select device_name, approved_user_id, encode(device_code_digest, 'hex') as digest,
              expires_at > clock_timestamp() + interval '9 minutes' as not_too_early,
              expires_at < clock_timestamp() + interval '11 minutes' as not_too_late
       from device_pairings where user_code = $1`,
      [pairing.userCode],
      { mode: "object" },
    );
    expect(result.rows).toEqual([
      {
        device_name: "studio",
        approved_user_id: null,
        digest: secretDigest(deviceCode),
        not_too_early: true,
        not_too_late: true,
      },
    ]);
  });

  it.each([
    ["配对缺少设备名", `${executorAuthPath}/pair`, {}],
    ["配对设备名为空白", `${executorAuthPath}/pair`, { deviceName: "   " }],
    ["兑换码格式错误", `${executorAuthPath}/token`, { deviceCode: "not-a-secret" }],
  ] as const)("%s 返回空 400", async (_name, path, body) => {
    const response = await postJson(path, body);
    expect(response.status).toBe(400);
    expect(await response.text()).toBe("");
  });

  it("待批准的配对可被预览，兑换返回 pending 且不登记设备", async () => {
    const user = await createWebUser();
    const pairing = await beginPairing("studio");

    const pending = await redeem(Redacted.value(pairing.deviceCode));
    expect(pending.status).toBe(200);
    expect(decodeTokenResponse(await pending.json())).toEqual({ status: "pending" });

    expect((await preview(pairing.userCode)).status).toBe(401);
    const visible = await preview(pairing.userCode, user.cookie);
    expect(visible.status).toBe(200);
    expect(await visible.json()).toEqual({ deviceName: "studio" });

    const devices = await server.db.query(
      "select count(*)::int as count from devices where user_id = $1",
      [user.userId],
      { mode: "object" },
    );
    expect(devices.rows).toEqual([{ count: 0 }]);
  });

  it("同一账号可连续预览待批准的配对", async () => {
    const user = await createWebUser();
    const pairing = await beginPairing("studio");

    for (let i = 0; i < 12; i++) {
      const response = await preview(pairing.userCode, user.cookie);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ deviceName: "studio" });
    }
  });

  it("切换账号后拒绝旧页面的批准，配对仍可由当前账号重新确认", async () => {
    const original = await createWebUser();
    const current = await createWebUser();
    const pairing = await beginPairing("studio");
    const response = await approve(pairing.userCode, "edited", {
      cookie: current.cookie,
      userId: original.userId,
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ _tag: "AccountChanged" });
    const visible = await preview(pairing.userCode, current.cookie);
    expect(await visible.json()).toEqual({ deviceName: "studio" });
    expect((await approve(pairing.userCode, "studio", current)).status).toBe(204);
  });

  it("批准请求缺少 expectedUserId 时返回 400", async () => {
    const { cookie } = await createWebUser();
    const { userCode } = await beginPairing("studio");
    const response = await postJson(
      `${userDevicePath}/approve`,
      { userCode, deviceName: "studio" },
      { cookie },
    );
    expect(response.status).toBe(400);
  });

  it("批准配对后预览失效，并按原批准资料幂等响应", async () => {
    const user = await createWebUser();
    const otherUser = await createWebUser();
    const pairing = await beginPairing("studio");

    const approved = await approve(pairing.userCode, "Workstation", user);
    expect(approved.status).toBe(204);
    expect(await approved.text()).toBe("");

    const gone = await preview(pairing.userCode, user.cookie);
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ _tag: "PairingUnavailable" });

    expect((await approve(pairing.userCode, "Workstation", user)).status).toBe(204);
    expect((await approve(pairing.userCode, "Other", user)).status).toBe(404);
    expect((await approve(pairing.userCode, "Workstation", otherUser)).status).toBe(404);

    const result = await server.db.query(
      "select approved_user_id, device_name from device_pairings where user_code = $1",
      [pairing.userCode],
      { mode: "object" },
    );
    expect(result.rows).toEqual([{ approved_user_id: user.userId, device_name: "Workstation" }]);
  });

  it("并发批准同一配对时只接受一组批准资料", async () => {
    const firstUser = await createWebUser();
    const secondUser = await createWebUser();
    const pairing = await beginPairing("studio");

    const responses = await Promise.all([
      approve(pairing.userCode, "studio", firstUser),
      approve(pairing.userCode, "studio", secondUser),
    ]);
    const statuses = responses.map((response) => response.status).toSorted((a, b) => a - b);
    expect(statuses).toEqual([204, 404]);
    const accepted = responses.findIndex((response) => response.status === 204);
    expect(accepted).toBeGreaterThanOrEqual(0);
    const acceptedUserId = [firstUser.userId, secondUser.userId][accepted];

    const result = await server.db.query(
      `select approved_user_id = $2 as accepted_user, device_name
       from device_pairings where user_code = $1`,
      [pairing.userCode, acceptedUserId],
      { mode: "object" },
    );
    expect(result.rows).toEqual([{ accepted_user: true, device_name: "studio" }]);
  });

  it("批准后兑换登记设备并返回一次性设备凭据", async () => {
    const user = await createWebUser();
    const pairing = await beginPairing("studio");
    expect((await approve(pairing.userCode, "Workstation", user)).status).toBe(204);

    const credentials = await redeemCredentials(Redacted.value(pairing.deviceCode));
    expect(credentials.deviceId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    const accessToken = Redacted.value(credentials.accessToken);
    expect(accessToken).toMatch(/^[0-9a-f]{64}$/);

    const devices = await server.db.query(
      `select user_id = $2 as owned, name, encode(access_token_digest, 'hex') as digest,
              registered_at between clock_timestamp() - interval '1 minute'
                              and clock_timestamp() + interval '1 minute' as registered_now
       from devices where id = $1`,
      [credentials.deviceId, user.userId],
      { mode: "object" },
    );
    expect(devices.rows).toEqual([
      { owned: true, name: "Workstation", digest: secretDigest(accessToken), registered_now: true },
    ]);

    const pairings = await server.db.query(
      `select device_code_digest is null as redeemed, approved_user_id = $2 as approved, device_name
       from device_pairings where user_code = $1`,
      [pairing.userCode, user.userId],
      { mode: "object" },
    );
    expect(pairings.rows).toEqual([{ redeemed: true, approved: true, device_name: "Workstation" }]);

    const repeated = await redeem(Redacted.value(pairing.deviceCode));
    expect(repeated.status).toBe(404);
    expect(await repeated.json()).toEqual({ _tag: "PairingUnavailable" });
    expect((await approve(pairing.userCode, "Workstation", user)).status).toBe(204);
  });

  it("同一兑换码并发兑换只登记一台设备", async () => {
    const user = await createWebUser();
    const pairing = await beginPairing("studio");
    expect((await approve(pairing.userCode, "studio", user)).status).toBe(204);
    const deviceCode = Redacted.value(pairing.deviceCode);

    const responses = await Promise.all([redeem(deviceCode), redeem(deviceCode)]);
    const statuses = responses.map((response) => response.status).toSorted((a, b) => a - b);
    expect(statuses).toEqual([200, 404]);

    const devices = await server.db.query(
      "select count(*)::int as count from devices where user_id = $1",
      [user.userId],
      { mode: "object" },
    );
    expect(devices.rows).toEqual([{ count: 1 }]);
  });

  it("过期配对的预览、批准和兑换均返回 404", async () => {
    const user = await createWebUser();
    const pairing = await beginPairing("studio");
    await server.db.execute(
      "update device_pairings set expires_at = clock_timestamp() - interval '1 minute' where user_code = $1",
      [pairing.userCode],
    );

    const previewResponse = await preview(pairing.userCode, user.cookie);
    expect(previewResponse.status).toBe(404);
    expect(await previewResponse.json()).toEqual({ _tag: "PairingUnavailable" });

    const approveResponse = await approve(pairing.userCode, "studio", user);
    expect(approveResponse.status).toBe(404);
    expect(await approveResponse.json()).toEqual({ _tag: "PairingUnavailable" });

    const tokenResponse = await redeem(Redacted.value(pairing.deviceCode));
    expect(tokenResponse.status).toBe(404);
    expect(await tokenResponse.json()).toEqual({ _tag: "PairingUnavailable" });

    const devices = await server.db.query(
      "select count(*)::int as count from devices where user_id = $1",
      [user.userId],
      { mode: "object" },
    );
    expect(devices.rows).toEqual([{ count: 0 }]);
  });

  it.for([
    { code: "P0001", status: 500 },
    { code: "55P03", status: 503 },
  ])(
    "兑换事务遇到 $code 时返回 $status，回滚登记并允许重新兑换",
    async ({ code, status }, { onTestFinished }) => {
      const user = await createWebUser();
      const pairing = await beginPairing("studio");
      expect((await approve(pairing.userCode, "studio", user)).status).toBe(204);
      const deviceCode = Redacted.value(pairing.deviceCode);

      await server.db.execute(
        `create function fail_pairing_redemption() returns trigger language plpgsql as $$
       begin raise exception 'injected redemption failure' using errcode = '${code}'; end $$`,
      );
      await server.db.execute(
        `create trigger fail_pairing_redemption before update of device_code_digest
       on device_pairings for each row execute function fail_pairing_redemption()`,
      );
      const removeInjection = async () => {
        await server.db.execute(
          "drop trigger if exists fail_pairing_redemption on device_pairings",
        );
        await server.db.execute("drop function if exists fail_pairing_redemption()");
      };
      onTestFinished(removeInjection);

      const failed = await redeem(deviceCode);
      expect(failed.status).toBe(status);
      expect(await failed.text()).not.toContain("injected redemption failure");
      await removeInjection();

      const devices = await server.db.query(
        "select count(*)::int as count from devices where user_id = $1",
        [user.userId],
        { mode: "object" },
      );
      expect(devices.rows).toEqual([{ count: 0 }]);
      const pairings = await server.db.query(
        `select device_code_digest is not null as redeemable, approved_user_id = $2 as approved
       from device_pairings where user_code = $1`,
        [pairing.userCode, user.userId],
        { mode: "object" },
      );
      expect(pairings.rows).toEqual([{ redeemable: true, approved: true }]);

      const retried = await redeemCredentials(deviceCode);
      expect(retried.status).toBe("ok");
    },
  );

  it("设备凭据校验返回设备 ID，并拒绝无效或已删除设备的凭据", async () => {
    const user = await createWebUser();
    const pairing = await beginPairing("studio");
    expect((await approve(pairing.userCode, "studio", user)).status).toBe(204);
    const credentials = await redeemCredentials(Redacted.value(pairing.deviceCode));
    const accessToken = Redacted.value(credentials.accessToken);

    const valid = await check(accessToken);
    expect(valid.status).toBe(200);
    expect(decodeCheckResponse(await valid.json())).toEqual({ deviceId: credentials.deviceId });

    const missing = await server.request(`${executorAuthPath}/check`);
    expect(missing.status).toBe(401);
    const malformed = await check("not-a-token");
    expect(malformed.status).toBe(401);
    expect(malformed.headers.get("www-authenticate")).toBe('Bearer error="invalid_token"');
    const unknown = await check("0".repeat(64));
    expect(unknown.status).toBe(401);

    await server.db.execute("delete from device_pairings where user_code = $1", [pairing.userCode]);
    expect((await check(accessToken)).status).toBe(200);

    await server.db.execute("delete from devices where id = $1", [credentials.deviceId]);
    const deleted = await check(accessToken);
    expect(deleted.status).toBe(401);
    expect(deleted.headers.get("www-authenticate")).toBe('Bearer error="invalid_token"');
  });

  function handshake(authorization?: string) {
    return new Promise<number | undefined>((resolve, reject) => {
      const request = get(server.origin + "/api/executor/connect", {
        headers: {
          connection: "Upgrade",
          upgrade: "websocket",
          "sec-websocket-version": "13",
          "sec-websocket-key": randomBytes(16).toString("base64"),
          ...(authorization === undefined ? {} : { authorization }),
        },
      });
      request.on("error", reject);
      request.on("response", (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on("upgrade", (response, socket) => {
        socket.destroy();
        resolve(response.statusCode);
      });
    });
  }

  it("WebSocket 握手拒绝缺失、格式错误和未知的设备凭据", async () => {
    expect(await handshake()).toBe(401);
    expect(await handshake("Bearer invalid")).toBe(401);
    expect(await handshake("Bearer " + "0".repeat(64))).toBe(401);
  });

  it("设备配对后可升级连接，删除设备后旧凭据无法再次握手", async () => {
    const user = await createWebUser();
    const pairing = await beginPairing();
    expect((await approve(pairing.userCode, "studio", user)).status).toBe(204);
    const credentials = await redeemCredentials(Redacted.value(pairing.deviceCode));
    const token = Redacted.value(credentials.accessToken);
    expect(await handshake("Basic " + token)).toBe(401);
    const plain = await server.request("/api/executor/connect", {
      headers: { authorization: "Bearer " + token },
    });
    expect(plain.status).toBe(400);
    expect(await handshake("Bearer " + token)).toBe(101);
    await server.db.execute("delete from devices where id = $1", [credentials.deviceId]);
    expect(await handshake("Bearer " + token)).toBe(401);
  });

  async function pairedAuthorization() {
    const user = await createWebUser();
    const pairing = await beginPairing();
    expect((await approve(pairing.userCode, "studio", user)).status).toBe(204);
    const credentials = await redeemCredentials(Redacted.value(pairing.deviceCode));
    return "Bearer " + Redacted.value(credentials.accessToken);
  }

  function connect(authorization: string, autoPong = true) {
    return new WebSocket(server.origin + "/api/executor/connect", {
      headers: { authorization },
      autoPong,
    });
  }

  it("目录请求核对会话和归属，仅转发到当前设备，断开后结束等待", async ({ onTestFinished }) => {
    const owner = await createWebUser();
    const other = await createWebUser();
    const pair = await beginPairing();
    await approve(pair.userCode, "studio", owner);
    const { deviceId, accessToken } = await redeemCredentials(Redacted.value(pair.deviceCode));
    const browse = (user = owner, path: string | null = null) =>
      postJson(
        userDevicePath + "/browse",
        { deviceId, expectedUserId: user.userId, path },
        { cookie: user.cookie },
      );
    expect((await browse({ ...owner, cookie: "" })).status).toBe(401);
    expect((await browse({ ...owner, cookie: other.cookie })).status).toBe(409);
    expect(await (await browse()).json()).toMatchObject({ reason: "offline" });
    const socket = connect("Bearer " + Redacted.value(accessToken));
    onTestFinished(() => socket.terminate());
    await once(socket, "open");
    await expect
      .poll(async () =>
        (
          await server.request(userDevicePath + "/list", { headers: { cookie: owner.cookie } })
        ).json(),
      )
      .toMatchObject({ devices: [{ deviceId, online: true }] });
    const next = once(socket, "message");
    expect(await (await browse(other)).json()).toMatchObject({ reason: "offline" });
    const pending = browse(owner, "/test");
    const request = JSON.parse(String((await next)[0]));
    expect(request).toMatchObject({ _tag: "Request", tag: "Browse", payload: { path: "/test" } });
    expect(request.id).toBeDefined();
    socket.terminate();
    expect(await (await pending).json()).toMatchObject({ reason: "offline" });
  });

  it("同一设备重新连接后，旧连接收到替换通知，新连接仍能被下一次连接接替", async ({
    onTestFinished,
  }) => {
    const authorization = await pairedAuthorization();
    const first = connect(authorization);
    onTestFinished(() => first.terminate());
    await once(first, "open");
    const firstClosed = once(first, "close");
    const second = connect(authorization);
    onTestFinished(() => second.terminate());
    await once(second, "open");
    expect((await firstClosed)[0]).toBe(4001);
    const secondClosed = once(second, "close");
    const third = connect(authorization);
    onTestFinished(() => third.terminate());
    await once(third, "open");
    expect((await secondClosed)[0]).toBe(4001);
    expect(third.readyState).toBe(WebSocket.OPEN);
  });

  it("设备正常回复心跳时保持在线，过期的 Pong 无法延续连接", async ({ onTestFinished }) => {
    const socket = connect(await pairedAuthorization(), false);
    onTestFinished(() => socket.terminate());
    const closed = once(socket, "close");
    const [first] = await once(socket, "ping");
    socket.pong(first);
    const [second] = await once(socket, "ping");
    expect(second).not.toEqual(first);
    socket.pong(first);
    expect((await closed)[0]).toBe(1006);
  });

  it("设备未回复心跳时服务端主动断开连接", async ({ onTestFinished }) => {
    const socket = connect(await pairedAuthorization(), false);
    onTestFinished(() => socket.terminate());
    const closed = once(socket, "close");
    await once(socket, "ping");
    expect((await closed)[0]).toBe(1006);
  });

  it("设备列表按账号隔离，同名编号在删除后重排，其他账号无法撤销凭据", async () => {
    const owner = await createWebUser();
    const other = await createWebUser();
    async function add() {
      const pair = await beginPairing();
      expect((await approve(pair.userCode, "studio", owner)).status).toBe(204);
      return redeemCredentials(Redacted.value(pair.deviceCode));
    }
    const first = await add();
    const second = await add();
    const list = (cookie: string) =>
      server.request(userDevicePath + "/list", { headers: { cookie } }).then((r) => r.json());
    expect((await server.request(userDevicePath + "/list")).status).toBe(401);
    expect(await list(owner.cookie)).toEqual({
      userId: owner.userId,
      devices: [
        { deviceId: first.deviceId, name: "studio", online: false },
        { deviceId: second.deviceId, name: "studio(1)", online: false },
      ],
    });
    expect(await list(other.cookie)).toEqual({ userId: other.userId, devices: [] });
    const remove = (cookie: string, expectedUserId: string) =>
      postJson(
        userDevicePath + "/remove",
        { deviceId: first.deviceId, expectedUserId },
        { cookie },
      );
    expect((await remove(other.cookie, owner.userId)).status).toBe(409);
    expect((await remove(other.cookie, other.userId)).status).toBe(204);
    expect((await check(Redacted.value(first.accessToken))).status).toBe(200);
    expect((await remove(owner.cookie, owner.userId)).status).toBe(204);
    expect((await check(Redacted.value(first.accessToken))).status).toBe(401);
    expect(await list(owner.cookie)).toEqual({
      userId: owner.userId,
      devices: [{ deviceId: second.deviceId, name: "studio", online: false }],
    });
  });
});
