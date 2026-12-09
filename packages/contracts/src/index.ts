import { HttpApi } from "effect/http-api";
import { ExecutorAuth } from "./executor/auth/group.ts";
import { Device } from "./user/device.ts";

export * from "./executor/index.ts";
export * from "./shared/index.ts";

export const RabiApi = HttpApi.make("RabiApi").add(
  Device.prefix("/api/user"),
  ExecutorAuth.prefix("/api/executor"),
);
