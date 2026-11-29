# Backlog

## 最小 Harness 闭环

阶段目标已确定，各步实现细节待讨论。

1. 完成 [daemon 启动凭据检查](20261129/004-daemon-credential-check.md)，随后建立 Executor 到 Server 的 WebSocket 连接并验证凭据。
2. 在 Server 接入 DeepSeek API，使最小 Agent Loop 能获取模型回复与工具调用。
3. 通过已认证的连接将模型发起的一次工具调用交给 Executor，并将执行结果返回 Server，供 Agent Loop 继续运行。
