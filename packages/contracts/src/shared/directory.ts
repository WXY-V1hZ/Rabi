import { Schema } from "effect";

export const DirectoryPath = Schema.NonEmptyString.check(
  Schema.isMaxLength(32768),
  Schema.isPattern(/^[^\0]+$/),
);
export const Directory = Schema.Struct({
  path: DirectoryPath,
  parent: Schema.NullOr(DirectoryPath),
  directories: Schema.Array(
    Schema.Struct({ name: Schema.NonEmptyString, path: DirectoryPath }),
  ).check(Schema.isMaxLength(4096)),
});

export const BrowseRequest = Schema.Struct({
  type: Schema.Literal("browse"),
  requestId: Schema.String.check(Schema.isUUID(4)),
  path: Schema.NullOr(DirectoryPath),
});

const failure = Schema.Literals(["denied", "missing", "invalid", "tooLarge", "busy", "failed"]);
export const BrowseResponse = Schema.Struct({
  type: Schema.Literal("browseResult"),
  requestId: BrowseRequest.fields.requestId,
  result: Schema.Union([Directory, failure]),
});

export class DirectoryError extends Schema.TaggedError<
  DirectoryError,
  { readonly brand: unique symbol }
>()(
  "DirectoryError",
  {
    reason: Schema.Union([failure, Schema.Literals(["offline", "timeout"])]),
  },
  { httpApiStatus: 422 },
) {}
