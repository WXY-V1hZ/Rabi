# 最小 Harness 闭环

**阶段**：目标已确认，待设计讨论。

## 目标

- Executor 主动连接 Server，通过 WebSocket 使用已保存的凭据完成认证。
- Server 接入 DeepSeek API，使最小 Agent Loop 能获取模型回复和工具调用。
- Server 通过已认证的连接将模型发起的一次工具调用交给 Executor。Executor 执行后返回结果，Agent Loop 使用结果继续运行。

## 起点

已验收 [daemon 启动凭据检查](../20261129/004-daemon-credential-check.md)。
