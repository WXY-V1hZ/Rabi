import { HttpApi } from "effect/http-api";
import { ExecutorAuth } from "./executor/index.ts";
import { Device, WebAuth } from "./user/index.ts";

export * from "./executor/index.ts";
export * from "./shared/index.ts";
export { WebAuth, WebLoginError, WebRedirect } from "./user/index.ts";

export const WebApi = HttpApi.make("WebApi").add(WebAuth, Device).prefix("/api/user");

export const ExecutorApi = HttpApi.make("ExecutorApi").add(ExecutorAuth).prefix("/api/executor");

export const RabiApi = HttpApi.make("RabiApi").addHttpApi(WebApi).addHttpApi(ExecutorApi);
