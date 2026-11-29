# 007 · 选择 Executor 并完成本地工具调用

**分诊:** `ready-for-agent`

**所属大任务**：[最小 Harness 闭环](../specs/minimal-harness.md)

**阻塞依赖**：[005 · Executor 认证上线与重连](005-executor-connection.md)、[006 · 无 Executor 的多轮对话](006-model-only-conversation.md)

## 目标

用户在会话中选择 Executor 后，Agent 能读取本地演示文件并据此回复。用户清除选择后，可以沿用原会话继续追问。

## 验收条件

- 用户可在两轮之间通过已登录的 HTTP 入口选择账号下的 Executor 或清除选择。其他账号的 Executor 无法选用，进行中的轮次拒绝变更选择。
- 选中在线 Executor 后，DeepSeek 发起的工具调用通过已认证的 WebSocket 下发。Executor 读取启动配置授权的本地文本，限制读取大小。模型无法通过工具参数指定文件路径。
- 成功的内容与明确的读取失败均作为对应工具调用的结果交回模型，由模型继续推进同一轮。清除选择后仍可追问，后续模型请求省略 Executor 工具定义。
- 自动化验收通过已登录的 HTTP 入口，使用实际 WebSocket、daemon 和演示工具，由可控模型响应驱动 Pi Agent。
- 使用真实 DeepSeek 跑通一次工具闭环。演示内容只在 Executor 本机，最终回复使用了从 Executor 返回的内容。

## 提交记录

暂无。

## 验收结果

待用户确认。
