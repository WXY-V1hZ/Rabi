# Pi 选型与 Rabi Agent Harness

调研以 Pi v1.8.0 为依据，评估模型调用、工具循环与持久化运行的职责如何划分。 [Pi v1.8.0](https://github.com/earendil-works/pi/releases/tag/v1.8.0) · [Agent Loop 选型决策](../adr/0003-use-pi-ai-for-model-calls.md)

## 评估场景

Rabi 需要在设备未上线时停在可恢复的位置，待设备上线后接续同一任务。命令已发出但结果未知时，先核实执行状态，再决定后续步骤。一次 Harness 运行结束只是任务的一个推进节点，任务的等待和进度由后端持久化。 [首版验收](../../PRD.md#首版验收) · [后端与 Harness 的职责](../adr/0002-backend-owns-task-resumption.md)

## 候选方案

| 方案            | 提供能力                           | 对 Rabi 的取舍                                                                                                                                                                    |
| --------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pi-ai`         | 统一接入模型供应商                 | Rabi 自行推进工具循环，可以在等待设备或结果时决定何时停止与接续，同时承担工具协调和运行事件的维护。 [Pi AI](https://github.com/earendil-works/pi/blob/main/packages/ai/README.md) |
| `pi-agent-core` | 推进模型与工具循环，并提供运行事件 | 减少通用循环的维护工作。设备等待和任务恢复需要适配 Core 的运行方式。 [Pi Agent Core](https://github.com/earendil-works/pi/blob/main/packages/agent/README.md)                     |
| `pi-durable`    | 持久会话、工具任务及暂停和接续     | 提供持久运行能力，采用时需要让 Rabi 的任务调度与其会话和任务模型衔接。 [Pi Durable v1.8.0](https://raw.githubusercontent.com/earendil-works/pi/v1.8.0/packages/durable/README.md) |

## Rabi 的选择

Rabi 采用 `pi-ai` 接入模型，由自己的 Harness 推进 Agent Loop。后端决定何时启动、等待或接续任务。这个划分使设备上线、执行结果确认和模型调用之间的次序能够遵循 Rabi 的任务规则。 [Agent Loop 选型决策](../adr/0003-use-pi-ai-for-model-calls.md) · [Rabi 架构](../architecture.md#云端后端与-agent-harness)
