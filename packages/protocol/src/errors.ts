import { Data, Redacted } from "effect";

/** 为 Rabi 内部错误提供固定标签和诊断消息，并遮蔽可选的底层原因。 */
export abstract class BaseError<Tag extends string> extends Data.Error<{
  readonly _tag: Tag;
  readonly message: string;
  readonly cause?: Redacted.Redacted<unknown>;
}> {
  protected constructor(
    tag: Tag,
    message: string,
    options?: { readonly cause: unknown },
  ) {
    super(
      options === undefined
        ? { _tag: tag, message }
        : { _tag: tag, message, cause: Redacted.make(options.cause) },
    );
    this.name = tag;
  }
}
