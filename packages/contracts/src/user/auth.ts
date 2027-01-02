import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
} from "effect/http-api";
import { WebSessionAuth } from "../shared/midwares.ts";
import { WebSessionIdentity } from "../shared/schemas.ts";

export const WebLoginError = Schema.Literals(["cancelled", "invalid_attempt", "unavailable"]);

export const WebRedirect = Schema.String.check(
  Schema.makeFilter((value) => {
    if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return false;
    if (Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))
      return false;
    // 路径规范化可能将 /a/..//host 变为 //host，导致跳转到外站。
    return !new URL(value, "https://rabi.invalid").pathname.startsWith("//");
  }),
);

const redirect = HttpApiSchema.WithHeaders(HttpApiSchema.Empty(302), {
  location: Schema.String,
});

const githubLogin = HttpApiEndpoint.get("githubLogin", "/github/login", {
  query: { redirect: Schema.optionalKey(WebRedirect) },
  success: redirect,
  error: [HttpApiError.BadRequestNoContent, HttpApiError.ServiceUnavailableNoContent],
});

// 参数缺失或重复时，由处理器统一重定向并报告登录尝试无效。
const callbackParam = Schema.optionalKey(Schema.Array(Schema.String));

const githubCallback = HttpApiEndpoint.get("githubCallback", "/github/callback", {
  query: { code: callbackParam, state: callbackParam, error: callbackParam },
  error: HttpApiError.ServiceUnavailableNoContent,
  success: redirect,
}).annotate(HttpApi.RedactedNames, { query: ["code", "state"] });

const account = HttpApiEndpoint.get("account", "/account", {
  success: WebSessionIdentity,
}).middleware(WebSessionAuth);

const logout = HttpApiEndpoint.post("logout", "/logout", {
  success: HttpApiSchema.NoContent,
  error: [HttpApiError.ForbiddenNoContent, HttpApiError.ServiceUnavailableNoContent],
});

export const WebAuth = HttpApiGroup.make("webAuth")
  .add(githubLogin, githubCallback, account, logout)
  .prefix("/auth");
