import { Data } from "effect";
import type { Effect } from "effect";

export interface OAuthIdentity {
  readonly provider: string;
  readonly providerUserId: string;
  readonly providerUsername: string;
}

export class OAuthLoginError extends Data.TaggedError("OAuthLoginError")<{
  reason: "cancelled" | "invalid_attempt" | "unavailable";
}> {}

interface AuthorizationRequest {
  readonly state: string;
  readonly redirectUri: string;
}

export interface OAuthProvider {
  readonly provider: string;
  readonly beginLogin: (request: AuthorizationRequest) => Effect.Effect<{
    readonly authorizationUrl: URL;
    readonly codeVerifier: string;
  }>;
  readonly completeLogin: (
    request: AuthorizationRequest & {
      readonly parameters: URLSearchParams;
      readonly codeVerifier: string;
    },
  ) => Effect.Effect<OAuthIdentity, OAuthLoginError>;
}
