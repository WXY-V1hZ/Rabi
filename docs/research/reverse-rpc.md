# 设备反向 RPC 验证

**结论**：项目锁定的 Effect 4.2.0 可以在设备主动建立的 WebSocket 上，由云端发起类型化调用。远程目录浏览现已采用该方案，Web 侧 HTTP 接口保持不变。

## 如何复现

在仓库根目录运行 `node apps/server/tests/experiments/reverseRpc.ts`。实验使用一个进程内的真实回环 WebSocket、随机端口、测试凭据和模拟目录处理器。无需启动开发服务、数据库或真实 daemon。断言失败时进程以非零状态退出。

## 连接角色

设备主动连接云端，云端持有该连接的 RPC Client。设备通过单连接适配器将已有的 Socket 交给 RPC Server，无需监听新端口。两端共享目录数据和错误 Schema。实验中用于同步检查取消的 Deferred 不参与 RPC 请求分发。

## 观察与限制

- 已验证无凭据拒绝、携带测试凭据接入、原生心跳、并发调用、业务错误解码、单次取消后复用连接、替换和撤销关闭码、突然断开时在途请求失败与处理器清理。
- 替换和撤销由实验主动发送关闭码。未串联实际设备认证、在线登记、自动重连或真实文件系统。处理器被中断不能证明操作系统已中止文件操作或子进程。
- 实验使用与业务相同的云端 RPC 客户端和共享契约。将客户端虚拟时钟推进一分钟后，设备只收到主动发出的目录请求，没有收到 RPC 心跳。原生 Ping/Pong 在真实回环连接上单独确认。该检查不等同于长时间运行验收。
- 集成测试和浏览器端到端测试另行覆盖实际握手、凭据、目录浏览和连接替换。未来增加有副作用的工具时，仍需独立保存执行记录，RPC 请求标识仅用于连接内的响应关联。

参考 [Rpc](https://effect.website/docs/v4/api/effect/rpc/Rpc)、[RpcClient](https://effect.website/docs/v4/api/effect/rpc/RpcClient)、[Socket](https://effect.website/docs/v4/api/effect/socket/Socket) 和 [HttpApi](https://effect.website/docs/v4/api/effect/http-api/HttpApi)。
