import { HttpApiEndpoint, HttpApiError, HttpApiSchema } from "effect/http-api";
import { Schema } from "effect";

/** 使用用户码批准申请，并以当前登录账号作为 Executor 的归属。 */
export const approveDeviceAuthorization = HttpApiEndpoint.post(
  "approveDeviceAuthorization",
  "/api/device/approve",
  {
    payload: Schema.Struct({
      userCode: Schema.String.check(
        Schema.isPattern(/^[0-9A-F]{4}-[0-9A-F]{4}$/),
      ),
    }),
    success: HttpApiSchema.NoContent,
    error: [
      HttpApiError.Forbidden,
      HttpApiError.Unauthorized,
      HttpApiError.NotFound,
      HttpApiError.Conflict,
      HttpApiError.InternalServerError,
    ],
  },
);
