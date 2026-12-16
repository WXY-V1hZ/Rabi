import { ManagedRuntime } from "effect";
import { ApiClient } from "./api";

export const runtime = ManagedRuntime.make(ApiClient.layer);

if (import.meta.hot) {
  import.meta.hot.dispose(() => runtime.dispose());
}
