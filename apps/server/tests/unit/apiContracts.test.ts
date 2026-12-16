import { ExecutorApi, RabiApi, WebApi } from "@rabi/contracts";
import { expect, it } from "vitest";

it("客户端只包含各自的接口组，服务端聚合两者", () => {
  expect(Object.keys(WebApi.groups).sort()).toEqual(["device", "webAuth"]);
  expect(Object.keys(ExecutorApi.groups)).toEqual(["executorAuth"]);
  expect(Object.keys(RabiApi.groups).sort()).toEqual(["device", "executorAuth", "webAuth"]);
});

it("聚合后保留客户端的完整路径，包括 GitHub 回调地址", () => {
  for (const api of [WebApi, RabiApi]) {
    expect(api.groups.webAuth.endpoints.githubCallback.path).toBe("/api/user/auth/github/callback");
    expect(api.groups.device.endpoints.preview.path).toBe("/api/user/device/preview");
  }
  for (const api of [ExecutorApi, RabiApi]) {
    expect(api.groups.executorAuth.endpoints.check.path).toBe("/api/executor/auth/check");
  }
});
