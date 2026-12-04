# Pi 包与 Rabi Agent Harness

调研以 Pi v1.8.0 和当时的主仓库文档为依据。Rabi 已确定后端与 Harness 的职责和进程内调用方式，选用 `pi-ai` 接入模型，由 Rabi Harness 推进 Agent Loop。 [Agent Loop 实现决策](../adr/0003-use-pi-ai-for-model-calls.md)

## 调研时的 Agent Core

调研时，Agent Core 的包名是 `@earendil-works/pi-agent-core`。旧的 `@mariozechner/pi-agent-core` 在 npm 标为弃用，指向新包。Pi 1.0 将实验性的 `AgentHarness`、会话存储和持久运行时从 Core 移出。Core 提供 `Agent`、低层 Agent Loop、工具调用和事件。 [npm 弃用说明](https://www.npmjs.com/package/%40mariozechner/pi-agent-core?activeTab=dependencies) · [Pi Agent Core 变更记录](https://github.com/earendil-works/pi/blob/main/packages/agent/CHANGELOG.md#100---2026-10-01) · [Pi v1.8.0](https://github.com/earendil-works/pi/releases/tag/v1.8.0)

## 模型调用与 Agent Loop

`pi-ai` 提供多模型供应商的统一接口。应用把消息和工具声明交给 `models.stream()` 或 `models.complete()`，取得模型消息、工具请求和用量信息。README 的工具示例由应用执行请求、把结果按 `toolCallId` 回填成 `toolResult`，然后再次调用模型。消息格式可以序列化，应用可以围绕它设计自己的保存和恢复方式。 [pi-ai README](https://github.com/earendil-works/pi/blob/main/packages/ai/README.md#tools)

`pi-agent-core` 依赖 `pi-ai`。应用为它注册带 `execute()` 的工具实现，Core 推进模型调用、工具执行、结果回填和下一轮模型调用，并提供运行事件及工具前后的钩子。Rabi 如果用 Core，就把普通模型与工具循环交给 Pi。如果直接用 `pi-ai`，Harness 可以在模型返回工具请求后先持久化，等端侧结果到达再决定何时发下一次模型请求，具体循环由 Rabi 维护。 [Pi Agent Core README](https://github.com/earendil-works/pi/blob/main/packages/agent/README.md) · [Core v1.8.0 依赖](https://raw.githubusercontent.com/earendil-works/pi/v1.8.0/packages/agent/package.json)

## 暂停与接续的接口约束

Pi 的普通工具执行会等待 `execute()` 返回，再得到工具结果。低层循环的 `finishTurn` 在工具批次处理以后运行，可以结束当前运行。低层 `agentLoopContinue` 对消息末尾有要求，源码注明其用途包括从用户消息或工具结果继续。Rabi 需要明确可恢复的运行位置，保存与原工具调用相配的结果，并由自己的调度唤醒下一次运行。仍在执行中的工具回调需要单独处理。 [Pi v1.8.0 Agent Loop 源码](https://raw.githubusercontent.com/earendil-works/pi/v1.8.0/packages/agent/src/agent-loop.ts)

命令发出前离线时，Rabi 需要在目标设备上线后接续任务。命令发出后断线、结果仍未知时，Rabi 需要先核实执行状态。一次 Harness 运行结束与任务完成是两个独立事件。 [首版验收场景](../../PRD.md#首版验收)

## 持久 Harness 路径

在调研版本中，`@earendil-works/pi-durable` 是独立的实验性 Harness，基于 `pi-ai` 和 Chord，提供持久会话、任务、工具及暂停和接续机制。采用它涉及接入其会话与任务运行模型。Rabi 已选择在 `pi-ai` 上自建 Harness，任务调度和设备等待由 Rabi 后端管理。具体恢复方法待验证。 [Pi Durable v1.8.0 文档](https://raw.githubusercontent.com/earendil-works/pi/v1.8.0/packages/durable/README.md) · [后端与 Harness 的职责](../adr/0002-backend-owns-task-resumption.md)

## 调研时的主仓库公开包

下表包名均带有 `@earendil-works/` 前缀。

| 包                | 用途                                                                                                                                                             |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pi-ai`           | 多模型供应商接入、请求流和统一消息类型。 [README](https://github.com/earendil-works/pi/blob/main/packages/ai/README.md)                                          |
| `pi-agent-core`   | 通用 Agent Loop、工具执行和运行事件。 [README](https://github.com/earendil-works/pi/blob/main/packages/agent/README.md)                                          |
| `pi-durable`      | 基于 `pi-ai` 与 Chord 的持久化 Harness，支持恢复会话与工具任务。 [README](https://raw.githubusercontent.com/earendil-works/pi/v1.8.0/packages/durable/README.md) |
| `pi-coding-agent` | 提供 `pi` 命令的完整编码 Agent，也有 SDK 和 RPC。 [SDK](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md)                        |
| `pi-env`          | 给 Pi Durable 用的远程执行环境。包含 SSH 连接端和 Rust daemon。 [README](https://raw.githubusercontent.com/earendil-works/pi/main/packages/env/README.md)        |
| `pi-mcp`          | MCP 客户端，用来发现与调用 MCP 服务端提供的能力。 [README](https://raw.githubusercontent.com/earendil-works/pi/main/packages/mcp/README.md)                      |
| `pi-codemode`     | 让模型生成的 JavaScript 在受限环境中组合调用注入的工具。 [README](https://raw.githubusercontent.com/earendil-works/pi/main/packages/codemode/README.md)          |
| `pi-schema`       | JSON Schema 构建和运行时校验。 [README](https://raw.githubusercontent.com/earendil-works/pi/main/packages/schema/README.md)                                      |
| `pi-telemetry`    | 遥测契约、类型 schema 和适配器测试支持。 [项目 README](https://github.com/earendil-works/pi#packages)                                                            |
| `pi-tui`          | 终端界面库，支持差分渲染。 [项目 README](https://github.com/earendil-works/pi#packages)                                                                          |
| `chord`           | 面向多进程应用的运行时，提供跨进程对象、持久文档、连接和插件机制。 [README](https://raw.githubusercontent.com/earendil-works/pi/v1.8.0/packages/chord/README.md) |

`pi-env` 的默认集成从运行端通过 SSH 访问设备。Rabi 的设备端主动连云模式有自己的接入和唤醒需求，可以参考 `pi-env` 的执行环境接口。 [Pi Env README](https://raw.githubusercontent.com/earendil-works/pi/main/packages/env/README.md)
