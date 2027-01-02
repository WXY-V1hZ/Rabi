import { Schema } from "effect";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { Directory, DirectoryError, DirectoryPath } from "../shared/directory.ts";

export * from "./auth.ts";

export const executorConnectionPath = "/api/executor/connect";
export const connectionReplacedCode = 4001;
export const credentialRevokedCode = 4002;

export const ExecutorRpcs = RpcGroup.make(
  Rpc.make("Browse", {
    payload: { path: Schema.NullOr(DirectoryPath) },
    success: Directory,
    error: DirectoryError,
  }),
);
