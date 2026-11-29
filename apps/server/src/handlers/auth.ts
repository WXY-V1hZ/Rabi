import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { AuthService } from "../services/AuthService.ts";

/** 将 `/api/auth/*` 的 HTTP 请求交给 Better Auth 处理。 */
export const AuthHandlers = Layer.unwrap(
  Effect.gen(function* () {
    const auth = yield* AuthService;
    return HttpRouter.add("*", "/api/auth/*", (request) =>
      Effect.gen(function* () {
        const webRequest = yield* HttpServerRequest.toWeb(request);
        const response = yield* auth.handle(webRequest);
        return HttpServerResponse.fromWeb(response);
      }).pipe(
        Effect.catchTag("AuthRequestFailed", (error) =>
          Effect.logError({ _tag: error._tag, message: error.message }).pipe(
            Effect.as(HttpServerResponse.empty({ status: 500 })),
          ),
        ),
      ),
    );
  }),
);
