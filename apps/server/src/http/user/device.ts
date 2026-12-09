import { PairingUnavailable, RabiApi, WebSessionAuth } from "@rabi/contracts";
import { Effect, Layer, Option } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { previewPairing } from "../../device/pairing.ts";

// 接入 Web 会话校验前，拒绝所有需要会话的请求。
export const WebSessionAuthPlaceholder = Layer.succeed(WebSessionAuth, () =>
  Effect.fail(new HttpApiError.Unauthorized()),
);

const notImplemented = () => Effect.succeed(HttpServerResponse.empty({ status: 501 }));

const preview = HttpApiBuilder.handler(
  RabiApi,
  "device",
  "preview",
  Effect.fnUntraced(function* ({ payload }) {
    const pairing = yield* Effect.orDie(previewPairing(payload.userCode));
    if (Option.isNone(pairing)) return yield* new PairingUnavailable({});
    return pairing.value;
  }),
);

export const DeviceHandlers = HttpApiBuilder.group(RabiApi, "device", (handlers) =>
  handlers.handleAll({
    preview,
    approve: notImplemented,
  }),
);
