import { HttpApi } from "effect/http-api";
import { Auth } from "./auth/group.ts";

export * from "./auth/index.ts";

export const ExecutorApi = HttpApi.make("ExecutorApi").add(Auth).prefix("/api/executor");
