import { HttpApi } from "effect/http-api";
import { OAuthGroup } from "./oauth/index.ts";
import { DeviceGroup } from "./device/index.ts";

/** 组合设备授权的 OAuth 端点与网页登录后的确认端点。 */
export const RabiApi = HttpApi.make("rabi").add(OAuthGroup).add(DeviceGroup);
