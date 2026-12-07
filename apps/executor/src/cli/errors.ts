import { CliError } from "effect/cli";

export const toCliError = (userMessage: string) => (cause?: unknown) =>
  new CliError.UserError({
    cause,
    userMessage,
  });
