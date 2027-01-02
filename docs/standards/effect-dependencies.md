# Effect 依赖注入规范

## 构造与装配

- Service 在 `make` 中通过 `yield*` 获取构造依赖，再用 `Layer.effect` 构建 Service。Service 方法的类型只声明调用时实际需要的环境。
- 固定的生产依赖在使用方所在模块通过 `Layer.provide` 装配。Service 的 `layer` 提供其生产实现，例如 GitHub OAuth 服务的 Layer 装配 HTTP Client。路由组在自己的模块中装配所用的 Service 和中间件。
- 应用入口组合路由组、命令或其他入口模块，并统一装配跨模块共享的启动配置和平台运行时。随运行环境变化的实现也在入口选择。
- 用 `Layer.mergeAll` 汇合并列的 Layer。用 `Layer.provide` 满足构造依赖。下游还直接需要被提供的 Service 时，用 `Layer.provideMerge` 保留它。 [Effect 4 · Managing Layers](https://effect.website/docs/v4/requirements-management/layers#combining-layers)

## 生命周期与测试

- 在同一次应用 Layer 构建中复用同一个 Layer 值，让多个使用方共享连接池等实例。按请求提供当前账号等请求数据，例如由鉴权中间件通过 `Effect.provideService` 注入 `CurrentUserId`。 [Effect 4 · Layer Memoization](https://effect.website/docs/v4/requirements-management/layer-memoization)
- 测试需要替换构造依赖时，Service 提供 `layerWithoutDependencies` 供测试装配所需的替身。Web 登录集成测试在外部 HTTP 边界模拟 GitHub 响应，使用真实 PostgreSQL 验证持久化。 [Effect 4 · Injecting Test Dependencies](https://effect.website/docs/v4/requirements-management/layers#injecting-test-dependencies) · [测试规范](tests.md)

## 远程调用

- Web 对外接口沿用 HttpApi。Server 与 Executor 在已认证的连接上使用 Effect RPC，共享请求、成功和业务错误 Schema，传输错误在调用边界转换。业务处理器不自行拼接协议消息或维护请求编号。
- Socket 适配器和 RPC 协议实例限定在单连接作用域。连接层负责鉴权、心跳、重连和关闭语义，RPC 负责业务帧、请求关联和中断通知。每条连接只允许一个业务消息读取器。升级 Effect 时复核心跳、重试、取消和连接释放行为，参见[反向 RPC 验证](../research/reverse-rpc.md)。
