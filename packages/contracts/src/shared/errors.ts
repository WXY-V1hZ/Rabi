import { Schema } from "effect";

export class PairingUnavailable extends Schema.TaggedError<
  PairingUnavailable,
  { readonly brand: unique symbol }
>()("PairingUnavailable", {}, { httpApiStatus: 404 }) {}

export class AccountChanged extends Schema.TaggedError<
  AccountChanged,
  { readonly brand: unique symbol }
>()("AccountChanged", {}, { httpApiStatus: 409 }) {}
