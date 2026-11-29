import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { RabiApi } from "protocol";
import { PublicUrl } from "../config.ts";
import { AuthService } from "../services/AuthService.ts";
import { OAuthService } from "../services/OAuthService.ts";

/** 校验网页来源与登录身份后，处理设备授权批准和拒绝。 */
export const DeviceHandlers = HttpApiBuilder.group(
  RabiApi,
  "device",
  (handlers) =>
    Effect.gen(function* () {
      const auth = yield* AuthService;
      const oauth = yield* OAuthService;
      const allowedOrigin = (yield* PublicUrl).origin;

      const decide = (
        headers: Headers,
        userCode: string,
        action: "approve" | "deny",
      ) =>
        Effect.gen(function* () {
          if (headers.get("origin") !== allowedOrigin) {
            return yield* new HttpApiError.Forbidden();
          }

          const userId = yield* auth.getUserId(headers).pipe(
            Effect.catchTag("SessionLookupFailed", (error) =>
              Effect.logError({
                _tag: error._tag,
                message: error.message,
              }).pipe(
                Effect.andThen(
                  Effect.fail(new HttpApiError.InternalServerError()),
                ),
              ),
            ),
          );
          if (userId === null) {
            return yield* new HttpApiError.Unauthorized();
          }

          const decision =
            action === "approve"
              ? oauth.approveDeviceAuthorization(userCode, userId)
              : oauth.denyDeviceAuthorization(userCode);

          yield* decision.pipe(
            Effect.catchTags({
              DeviceAuthorizationNotFound: () =>
                Effect.fail(new HttpApiError.NotFound()),
              DeviceAuthorizationAlreadyDecided: () =>
                Effect.fail(new HttpApiError.Conflict()),
            }),
          );
        });

      return handlers.handleAll({
        approveDeviceAuthorization: ({ request, payload }) =>
          decide(new Headers(request.headers), payload.userCode, "approve"),
        denyDeviceAuthorization: ({ request, payload }) =>
          decide(new Headers(request.headers), payload.userCode, "deny"),
      });
    }),
);
