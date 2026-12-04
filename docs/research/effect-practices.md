# Effect 4 调研与 Rabi 首版架构建议

调研日期为 2026 年 12 月 4 日。以下架构建议供技术栈讨论。

## 版本与依赖

Effect 4 核心已发布稳定版。v4 发行说明要求 `effect` 和同一发行系列的 `@effect/*` 包使用一致的版本，例如 `@effect/platform-node` 和 `@effect/vitest`。建议通过 workspace 固定版本，并在升级时一起验证。官方对 `unstable` 和 `experimental` 模块有单独的稳定性说明，这些接口可能在次版本或补丁版本中变化。 [Effect 4.0 发布说明](https://github.com/Effect-TS/effect/releases/tag/effect%404.0.0) · [Effect 4.0 官方公告](https://effect.website/blog/releases/effect/40)

## 依赖组装与资源生命周期

用 `Context.Service` 表达跨模块使用的 I/O 能力，用 `Layer` 提供实际实现。在 `server` 和 `executor` 的进程入口分别组装公共依赖，并复用同一个 Layer 实例，避免请求或任务各自创建连接池。纯领域规则可以保持为普通 TypeScript 函数。数据库连接池、网络连接和子进程等资源使用适合其生命周期的 `Scope`，由 `NodeRuntime.runMain` 接管进程入口和正常终止时的清理。 [Managing Layers](https://effect.website/docs/v4/requirements-management/layers) · [Layer Memoization](https://effect.website/docs/v4/requirements-management/layer-memoization) · [Scope](https://effect.website/docs/v4/resource-management/scope) · [NodeRuntime](https://effect.website/docs/v4/api/platform-node/NodeRuntime)

## PostgreSQL

Drizzle 的原生 Effect PostgreSQL 指南使用 `drizzle-orm@rc`、`drizzle-kit@rc` 和 `@effect/sql-pg`。首版建议使用 Drizzle 稳定渠道和它支持的 `node-postgres` 驱动，在 `server` 的数据库实现中用 `Effect.tryPromise` 把 Promise 失败映射为可识别的错误。保留 Drizzle 的查询和事务能力。数据库表定义与迁移归 `server`，由 Drizzle Kit 生成和应用 SQL 迁移。 [Drizzle 发布记录](https://github.com/drizzle-team/drizzle-orm/releases) · [Effect Postgres 指南](https://orm.drizzle.team/docs/connect-effect-postgres) · [PostgreSQL 驱动](https://orm.drizzle.team/docs/get-started-postgresql) · [Creating Effects](https://effect.website/docs/v4/getting-started/creating-effects) · [Drizzle Kit 迁移](https://orm.drizzle.team/docs/kit-overview)

## 领域模型与通信契约

Effect Schema 能从同一份定义得到 TypeScript 类型和运行时编解码。Rabi 可用它定义浏览器 HTTP 的请求、响应和事件，以及端侧协议的消息。两套契约可以先共处一包，分别提供入口。领域模型、任务推进规则和数据库表定义先归 `server`，在网络接口处映射为公开数据。Effect `HttpApi` 可以从同一份声明生成有类型的客户端，但当前参考文档标为 `unstable`，适合作为单独评估的 HTTP 实现选择。 [Effect Schema](https://effect.website/docs/v4/schema/introduction) · [HttpApiClient](https://effect.website/docs/v4/api/effect/http-api/HttpApiClient)

## 后台工作与恢复

`Schedule`、`Effect.retry` 和进程里的 fiber 适合运行中调度和处理临时失败。官方文档明确指出，这类调度随 runtime 生命周期结束。Rabi 的任务等待、进度与执行结果需要有跨进程持久记录，随后才能处理服务重启或设备重新上线。Effect Workflow 和 Cluster 提供相应能力，但相关接口当前标为 `unstable`。建议单独评估持久化调度实现，并通过「命令可能已执行，结果却未确认」检验恢复语义。 [Using schedules](https://effect.website/docs/v4/scheduling/using-schedules) · [WorkflowEngine](https://effect.website/docs/v4/api/effect/workflow/WorkflowEngine) · [ClusterSchema](https://effect.website/docs/v4/api/effect/cluster/ClusterSchema)

## 首轮技术栈建议

采用 pnpm workspace 管理 `apps/server`、`apps/web`、`apps/executor` 和 `packages/contracts`。`server` 和 `executor` 使用 Node.js 26 LTS 与 Effect 4，各自组装平台依赖。`web` 使用 React、Vite 和浏览器原生 `fetch`。 [Node.js 26 LTS](https://nodejs.org/en/blog/release/v26.13.0/) · [Effect Platform](https://effect.website/docs/v4/platform/introduction) · [Vite](https://vite.dev/guide/)

## pnpm Workspace

用根目录的 `pnpm-workspace.yaml` 把成员限定为 `apps/*` 和 `packages/*`，各应用使用自己的 `package.json` 声明直接依赖。内部依赖用 `workspace:*`，由 pnpm 确保解析到本仓库的包。Rabi 的 workspace 共享根锁文件。用 catalog 集中声明 Effect 系列的精确版本，应用通过 `catalog:` 引用。根目录可用 `pnpm --filter` 针对单个应用执行命令。Effect 官方仓库也显式列出 workspace 的各个成员路径。 [pnpm Workspace](https://pnpm.io/workspaces) · [pnpm Settings](https://pnpm.io/settings) · [pnpm Catalogs](https://pnpm.io/catalogs) · [pnpm Filtering](https://pnpm.io/filtering) · [Effect 的 workspace 配置](https://raw.githubusercontent.com/Effect-TS/effect/main/pnpm-workspace.yaml)

## Effect 版本与源码快照

建议以 `4.2.0` 作为初始固定版本。npm 将该版本标为 `latest`，官方源码有对应的 `effect@4.2.0` tag。应用从注册表安装固定版本。将同一个 tag 用 Git subtree 导入 `vendor/effect` 供查阅，放在 Rabi workspace 成员路径之外。建议用 `--squash` 导入，并把依赖与源码快照一起升级。Git 的 subtree 文档说明，`--squash` 会把一次上游导入压缩为一条上游提交。 [Effect npm 版本](https://www.npmjs.com/package/effect?activeTab=versions) · [Effect 4.2.0 源码版本](https://github.com/Effect-TS/effect/releases/tag/effect%404.2.0) · [Git subtree 文档](https://github.com/git/git/blob/master/contrib/subtree/git-subtree.adoc)
