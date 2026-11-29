import { HttpApiGroup } from "effect/http-api";
import { requestAccessToken } from "./RequestAccessToken.ts";
import { requestDeviceCode } from "./RequestDeviceCode.ts";

/** 汇集设备授权申请与令牌领取的 OAuth 端点。 */
export const OAuthGroup = HttpApiGroup.make("oauth")
  .add(requestDeviceCode)
  .add(requestAccessToken);
