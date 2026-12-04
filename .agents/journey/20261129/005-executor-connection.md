# 005 · Executor 认证上线与重连

**分诊:** `ready-for-agent`

**所属大任务**：[最小 Harness 闭环](../specs/minimal-harness.md)

**阻塞依赖**：[004 · daemon 启动时检查本地凭据](004-daemon-credential-check.md)

## 目标

用户以前台模式启动 daemon 后，Executor 使用已保存的凭据上线。网络中断时，Server 能识别离线，网络恢复后 daemon 能重连。

## 验收条件

- `rabi daemon` 使用凭据中的 Server 地址和 Executor 身份发起 WebSocket 连接。Server 在 HTTP Upgrade 前验证身份、令牌摘要、有效期、撤销和解绑状态。有效连接上线，无效凭据被拒绝。
- 远程地址使用 WSS，本机环回开发可使用 WS。连接和认证输出不包含令牌。
- 关闭、连接错误或 Ping/Pong 心跳失联均能触发离线判定，心跳用例覆盖没有关闭通知的情况。
- 网络故障后 daemon 退避重连。凭据被拒绝时停止重连并提示重新授权。
- 同一 Executor 的新有效连接接管旧连接。旧 daemon 收到接管通知后停止重连，旧连接关闭不会移除新连接。

## 提交记录

- 2026-12-04 · 实现 Executor 的 WebSocket 升级认证、心跳失联检测、退避重连和同身份连接接管。共享协议、Server 和 Executor 的只读类型检查通过，仓库 lint 和格式检查通过。WebSocket 与 PostgreSQL 集成测试已补齐，待运行。

## 验收结果

待用户确认。
