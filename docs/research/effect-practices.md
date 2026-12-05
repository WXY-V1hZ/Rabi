# Effect 4 调研与 Rabi 首版架构建议

调研日期为 2026 年 12 月 4 日。上游版本、发行渠道和 API 稳定性以调研时的资料为准。 [Rabi 技术架构与开发环境](../architecture.md)

## 版本与依赖

Effect 4 核心已发布稳定版。v4 发行说明要求 `effect` 和同一发行系列的 `@effect/*` 包使用一致的版本，例如 `@effect/platform-node` 和 `@effect/vitest`。建议通过 workspace 固定版本，并在升级时一起验证。官方对 `unstable` 和 `experimental` 模块有单独的稳定性说明，这些接口可能在次版本或补丁版本中变化。 [Effect 4.0 发布说明](https://github.com/Effect-TS/effect/releases/tag/effect%404.0.0) · [Effect 4.0 官方公告](https://effect.website/blog/releases/effect/40)

## 依赖组装与资源生命周期

用 `Context.Service` 表达跨模块使用的 I/O 能力，用 `Layer` 提供实际实现。在 `server` 和 `executor` 的进程入口分别组装公共依赖，并复用同一个 Layer 实例，避免请求或任务各自创建连接池。纯领域规则可以保持为普通 TypeScript 函数。数据库连接池、网络连接和子进程等资源使用适合其生命周期的 `Scope`，由 `NodeRuntime.runMain` 接管进程入口和正常终止时的清理。 [Managing Layers](https://effect.website/docs/v4/requirements-management/layers) · [Layer Memoization](https://effect.website/docs/v4/requirements-management/layer-memoization) · [Scope](https://effect.website/docs/v4/resource-management/scope) · [NodeRuntime](https://effect.website/docs/v4/api/platform-node/NodeRuntime)

## 应用代码与测试

`Effect.gen` 支持用 `yield*` 编排多步操作。命名的 `Effect.fn` 可为 Effect 函数添加追踪信息。预期失败进入类型化错误通道，可以用 `Data.TaggedError` 和 `Effect.catchTag` 区分处理。缺陷与中断由 `Cause` 表达。`Config` 定义配置的读取与校验，测试可换用内存 `ConfigProvider`。 [Using Generators](https://effect.website/docs/v4/getting-started/using-generators) · [Effect API](https://effect.website/docs/v4/api/effect/Effect#fn) · [Two Types of Errors](https://effect.website/docs/v4/error-management/two-error-types) · [Yieldable Errors](https://effect.website/docs/v4/error-management/yieldable-errors) · [Configuration](https://effect.website/docs/v4/configuration)

与仓库 Effect 版本对应的 `@effect/vitest@4.2.0` 将 `vitest >=5.0.0 <6.0.0` 声明为 peer 依赖。`it.effect` 提供独立的测试作用域和 `TestClock`。`it.live` 使用真实环境下的 Effect 默认服务，应用自己的依赖仍由测试显式提供。`TestClock` 可以推进经过 Effect 时钟的等待。Vitest 的 `projects` 支持为 monorepo 内不同测试环境定义配置。 [Vitest 适配器与示例](../../vendor/effect/packages/vitest/README.md) · [固定版本的依赖声明](../../vendor/effect/packages/vitest/package.json) · [TestClock](https://effect.website/docs/v4/testing/testclock) · [Vitest Test Projects](https://vitest.dev/guide/projects)

## PostgreSQL

调研时，Drizzle 的原生 Effect PostgreSQL 指南使用 `drizzle-orm@rc`、`drizzle-kit@rc` 和 `@effect/sql-pg`。首版建议使用 Drizzle 稳定渠道和它支持的 `node-postgres` 驱动，在 `server` 的数据库实现中用 `Effect.tryPromise` 把 Promise 失败映射为可识别的错误。保留 Drizzle 的查询和事务能力。数据库表定义与迁移归 `server`，由 Drizzle Kit 生成和应用 SQL 迁移。 [Drizzle 发布记录](https://github.com/drizzle-team/drizzle-orm/releases) · [Effect Postgres 指南](https://orm.drizzle.team/docs/connect-effect-postgres) · [PostgreSQL 驱动](https://orm.drizzle.team/docs/get-started-postgresql) · [Creating Effects](https://effect.website/docs/v4/getting-started/creating-effects) · [Drizzle Kit 迁移](https://orm.drizzle.team/docs/kit-overview)

## 领域模型与通信契约

Effect Schema 能从同一份定义得到 TypeScript 类型和运行时编解码。Rabi 可用它定义浏览器 HTTP 的请求、响应和事件，以及端侧协议的消息。两套契约共用 `@rabi/contracts` 根入口。领域模型、任务推进规则和数据库表定义先归 `server`，在网络接口处映射为公开数据。Effect `HttpApi` 可以从同一份声明生成有类型的客户端。调研时参考文档将其标为 `unstable`。目前 Executor 的设备配对已用它声明端点并生成有类型的客户端，服务端 handler 待实现。 [Effect Schema](https://effect.website/docs/v4/schema/introduction) · [HttpApiClient](https://effect.website/docs/v4/api/effect/http-api/HttpApiClient)

## 后台工作与恢复

`Schedule`、`Effect.retry` 和进程里的 fiber 适合运行中调度和处理临时失败。官方文档明确指出，这类调度随 runtime 生命周期结束。Rabi 的任务等待、进度与执行结果需要有跨进程持久记录，随后才能处理服务重启或设备重新上线。调研时，Effect Workflow 和 Cluster 的相关接口标为 `unstable`。建议单独评估持久化调度实现，并通过「命令可能已执行，结果却未确认」检验恢复语义。 [Using schedules](https://effect.website/docs/v4/scheduling/using-schedules) · [WorkflowEngine](https://effect.website/docs/v4/api/effect/workflow/WorkflowEngine) · [ClusterSchema](https://effect.website/docs/v4/api/effect/cluster/ClusterSchema)

## 首轮技术栈建议

采用 pnpm workspace 管理 `apps/server`、`apps/web`、`apps/executor` 和 `packages/contracts`。`server` 和 `executor` 使用 Node.js 26 LTS 与 Effect 4，各自组装平台依赖。`web` 使用 React、Vite 和浏览器原生 `fetch`。 [Node.js 26 LTS](https://nodejs.org/en/blog/release/v26.13.0/) · [Effect Platform](https://effect.website/docs/v4/platform/introduction) · [Vite](https://vite.dev/guide/)

## pnpm Workspace

用根目录的 `pnpm-workspace.yaml` 把成员限定为 `apps/*` 和 `packages/*`，各应用使用自己的 `package.json` 声明直接依赖。内部依赖用 `workspace:*`，由 pnpm 确保解析到本仓库的包。Rabi 的 workspace 共享根锁文件。用 catalog 集中声明 Effect 系列的精确版本，应用通过 `catalog:` 引用。根目录可用 `pnpm --filter` 针对单个应用执行命令。Effect 官方仓库也显式列出 workspace 的各个成员路径。 [pnpm Workspace](https://pnpm.io/workspaces) · [pnpm Settings](https://pnpm.io/settings) · [pnpm Catalogs](https://pnpm.io/catalogs) · [pnpm Filtering](https://pnpm.io/filtering) · [Effect 的 workspace 配置](https://raw.githubusercontent.com/Effect-TS/effect/main/pnpm-workspace.yaml)

## Effect 版本与源码快照

Rabi 采用 `4.2.0` 作为初始固定版本。`server` 从 npm 注册表安装发布包。上游 `effect@4.2.0` tag 已通过 `git subtree --squash` 导入 `vendor/effect`，供本地查阅。以后同步升级依赖版本和源码快照，仓库当前版本以 pnpm catalog 和锁文件为准。 [Rabi 版本配置](../../pnpm-workspace.yaml) · [Effect 4.2.0 源码版本](https://github.com/Effect-TS/effect/releases/tag/effect%404.2.0) · [Git subtree 文档](https://github.com/git/git/blob/master/contrib/subtree/git-subtree.adoc)
