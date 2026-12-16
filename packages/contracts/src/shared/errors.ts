import { Schema } from "effect";

export class PairingUnavailable extends Schema.TaggedError<
  PairingUnavailable,
  { readonly brand: unique symbol }
>()("PairingUnavailable", {}, { httpApiStatus: 404 }) {}
