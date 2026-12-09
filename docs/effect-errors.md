# Effect 错误处理规范

## 错误通道

- 用带标签的类型表示调用方需要识别的预期失败，并放入 `Effect` 的错误通道 `E`。用 `Option` 表达正常缺省。设备尚无本地凭据时返回 `Option.none`，服务端拒绝已提供的设备凭据时返回 `InvalidDeviceCredential`。
- 仅在本地错误通道传播的错误可用 `Data.TaggedError`。需要 Schema 校验或编解码的错误用 `Schema.TaggedError`。 [Effect Schema 规范](schema.md)
- 用必填参数或必需的 Context 服务表达调用前提。需要用 `Context.Reference` 传递单次调用的数据时，在提供该接口的模块内负责注入，让调用方通过接口传入所需数据。凭据校验的调用方应显式传入设备 token，私有 Reference 的 `undefined` 只用于运行时守卫。
- 程序不变量被破坏时，在发现问题的位置使用 `Effect.die`。例如，已进入凭据校验却缺少调用方应提供的 token。重试、回退和用户提示针对具体的预期失败。取消操作沿中断传播。

## 错误转换与恢复

- 对错误应用同一转换时用 `Effect.mapError`，观察或记录错误时用 `Effect.tapError`。按错误标签选择处理方式时，单个标签用 `Effect.catchTag`，多个标签用 `Effect.catchTags`。
- 汇总多个预期错误时，用穷尽匹配或明确的返回类型检查边界的错误集合。增加错误类型时，在该边界明确它的处理方式。

## CLI 命令

- API、服务和共享契约保留自己的错误类型。CLI 在命令边界用 `Effect.catchTag` 或 `Effect.catchTags` 列出需要报告的错误标签，并在分支中用 `toCliError` 转为 `CliError.UserError`。用 `cause` 保留原错误，用独立的 `userMessage` 指明失败阶段和可用的恢复动作。提示只使用适合写到终端的信息，由 `Command.run` 渲染。
- 根据失败时已经完成的操作给出恢复入口。例如设备凭据保存失败时，提示在 Web 删除刚添加的设备后运行 `rabi login`。设备凭据已保存而 daemon 启动失败时，提示运行 `rabi restart`。按 [测试规范](tests.md#结构敏感性审查) 验证错误、恢复入口和失败后的状态。
