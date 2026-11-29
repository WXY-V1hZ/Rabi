import { Schema } from "effect";
import { snakeCaseKeys } from "./utils.ts";

/** 设备码授权的 OAuth `grant_type` 值。 */
export const DeviceCodeGrant = "urn:ietf:params:oauth:grant-type:device_code";

/** 定义 OAuth 响应的错误码、可选说明和说明链接。 */
export const OAuthErrorBody = snakeCaseKeys({
  error: Schema.NonEmptyString,
  errorDescription: Schema.optionalKey(Schema.String),
  errorUri: Schema.optionalKey(Schema.String),
});
