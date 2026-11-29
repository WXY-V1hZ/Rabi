import { HttpApiGroup } from "effect/http-api";
import { denyDeviceAuthorization } from "./DenyDeviceAuthorization.ts";
import { approveDeviceAuthorization } from "./ApproveDeviceAuthorization.ts";

/** 汇集网页登录用户批准和拒绝设备授权的端点。 */
export const DeviceGroup = HttpApiGroup.make("device").add(
  denyDeviceAuthorization,
  approveDeviceAuthorization,
);
