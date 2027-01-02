# Rabi 文档索引

## 项目入口

- 查各阶段已实现功能、待验证项和首版验收进度。 [开发进度与路线图](roadmap.md)
- 查首版产品目标、用户场景、需求和验收条件。 [产品需求](../PRD.md)
- 查 Rabi 账号、Web 会话、设备配对、任务等领域术语的定义。 [术语表](../GLOSSARY.md)
- 查仓库布局、应用职责、服务端依赖关系和本地数据库命令。 [项目架构](architecture.md)

## 功能设计

- 查设备主动连接、云端发起调用的验证范围和限制。 [设备反向 RPC 验证](research/reverse-rpc.md)
- 查受保护页面的会话检查、登录回跳、短码预览、批准和异常恢复。 [Web 登录与设备确认页](design/web-auth.md)
- 查 Executor 的职责、设备接入流程、配对 HTTP 契约、凭据管理、在线状态和远程目录浏览。 [Executor 设计](design/executor.md)

## 数据库设计

- 查 OAuth 登录尝试、Rabi 账号和 Web 会话的表结构，以及登录、账号查询、续期和退出的 HTTP 契约。 [Web 登录与会话](database/web-auth-db.md)
- 查配对和设备表、配对状态，以及预览、批准、兑换的读写规则和验收场景。 [设备配对数据库](database/device-pairing-db.md)

## 工程规范

- 审查模块深度、业务规则归属、框架职责、配置派生、技术选型、本地数据库操作或新增规范时，查通用规则。 [通用代码规范](standards/code.md)
- 设计或审查 Web 虚拟文件路由、自动代码分割、鉴权、查询、缓存和提交恢复时，查 [Web 服务端状态管理规范](standards/web-server-state.md)。
- 设计或审查 Effect Service、Layer、远程调用、请求级依赖或测试替身时，查构造、提供和共享规则。 [Effect 依赖注入规范](standards/effect-dependencies.md)
- 设计或审查 Effect 错误通道、基础设施故障、诊断、调度、超时或 CLI 恢复提示时，查错误分类和边界处理规则。 [Effect 错误处理规范](standards/effect-errors.md)
- 定义或审查 Schema、brand、Opaque 或 Schema 类时，查类型选择和编解码规则。 [Effect Schema 规范](standards/schema.md)
- 编写或运行测试时，查测试层级、目录、断言原则和 Server 集成测试环境和浏览器端到端测试。 [测试规范](standards/tests.md)
