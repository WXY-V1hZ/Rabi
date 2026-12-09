import { HttpApi } from "effect/http-api";
import { UserApi } from "./user/index.ts";
import { ExecutorApi } from "./executor/index.ts";

export * from "./user/index.ts";
export * from "./executor/index.ts";
export * from "./shared/index.ts";

export const RabiApi = HttpApi.make("UserApi").addHttpApi(UserApi).addHttpApi(ExecutorApi);
