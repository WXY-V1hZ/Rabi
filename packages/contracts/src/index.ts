import { HttpApi } from "effect/http-api";
import { ExecutorAuth } from "./executor/index.ts";
import { Device, WebAuth } from "./user/index.ts";

export * from "./executor/index.ts";
export * from "./shared/index.ts";
export { WebAuth, WebLoginError } from "./user/index.ts";

export const RabiApi = HttpApi.make("RabiApi").add(
  Device.prefix("/api/user"),
  WebAuth,
  ExecutorAuth.prefix("/api/executor"),
);
