# 004 · daemon 启动时检查本地凭据

## 目标

让 daemon 在启动时读取并校验由 `rabi login` 保存的本地连接凭据，为建立 WebSocket 连接提供所需数据。

## 起点

复用[本地凭据保存](../20261128/003-local-executor-credential.md)使用的文件路径与格式。连接目标采用凭据中的 `serverUrl`。

## 验收条件

- 从前台运行 `rabi daemon`。有效凭据可供 daemon 使用，本阶段报告已加载并退出。输出中不包含令牌。
- 缺少凭据时以退出码 `0` 结束。
- 凭据损坏或过期时使用退出码 `2`，并分别提示原因。该退出码供后续 systemd 配置识别。

## 提交记录

- 2026-11-29 · 前台 `rabi daemon` 读取并校验本地凭据。Executor 17 项测试、Executor 类型检查、仓库 lint 和格式检查通过。

## 验收结果

用户已确认验收。Executor 17 项测试通过，验证 `rabi login` 写出的凭据可由 daemon 的读取逻辑加载。前台入口用例覆盖有效、缺失、损坏、远程 HTTP 地址和过期凭据，并校验退出码与输出。Executor 类型检查、仓库 lint 和格式检查通过。
