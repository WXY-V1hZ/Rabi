import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { ExecutorId, executorConnectionPath, executorIdHeader } from "protocol";
import { ExecutorConnectionAuth } from "../services/ExecutorConnectionAuth.ts";
import { ExecutorConnections } from "../services/ExecutorConnections.ts";

const readExecutorId = Schema.decodeUnknownOption(ExecutorId);

/** 在 WebSocket Upgrade 前验证 Executor 凭据，并交由应用连接表管理。 */
export const ExecutorConnectionHandlers = Layer.unwrap(
  Effect.gen(function* () {
    const auth = yield* ExecutorConnectionAuth;
    const connections = yield* ExecutorConnections;

    return HttpRouter.add("GET", executorConnectionPath, (request) =>
      Effect.gen(function* () {
        if (request.headers.upgrade?.toLowerCase() !== "websocket") {
          return HttpServerResponse.empty({
            status: 426,
            headers: { upgrade: "websocket" },
          });
        }

        const executorId = readExecutorId(request.headers[executorIdHeader]);
        const token = /^Bearer ([A-Za-z0-9_-]+)$/i.exec(
          request.headers.authorization ?? "",
        )?.[1];
        if (Option.isNone(executorId) || token === undefined) {
          return HttpServerResponse.empty({ status: 401 });
        }

        yield* auth.authenticate(executorId.value, Redacted.make(token));
        const socket = yield* request.upgrade;
        yield* connections.serve(executorId.value, socket).pipe(Effect.ignore);
        return HttpServerResponse.empty();
      }).pipe(
        Effect.catchTags({
          ExecutorConnectionRejected: () =>
            Effect.succeed(HttpServerResponse.empty({ status: 401 })),
          ExecutorCredentialLookupFailed: (error) =>
            Effect.logError({ _tag: error._tag, message: error.message }).pipe(
              Effect.as(HttpServerResponse.empty({ status: 503 })),
            ),
        }),
      ),
    );
  }),
);
