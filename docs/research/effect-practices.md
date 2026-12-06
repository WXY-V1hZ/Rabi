# Rabi 的 Effect 选型依据

调研日期为 2026 年 12 月 4 日。关于上游组件成熟度的判断以当时资料为准。 [Rabi 架构与仓库布局](../architecture.md)

## 版本与依赖

Effect 4 是服务端与 Executor 的基础工具栈。其核心已在调研时发布稳定版，部分模块仍处于不稳定或实验阶段。仓库集中固定 Effect 系列依赖版本，并保存匹配的上游源码快照，便于核对当前依赖的行为。依赖版本由 workspace 配置与锁文件记录。 [Effect 4.0 发布说明](https://github.com/Effect-TS/effect/releases/tag/effect%404.0.0) · [Workspace 配置](../../pnpm-workspace.yaml)

## 进程与资源边界

数据库连接池由服务端进程共享，设备连接和端侧子进程由 Executor 管理。资源随所属进程或会话结束而释放。领域规则与外部 I/O 分离，便于独立验证任务接续和设备状态的判断。 [Effect 依赖管理](https://effect.website/docs/v4/requirements-management/layers) · [Effect 资源生命周期](https://effect.website/docs/v4/resource-management/scope)

## PostgreSQL 接入

调研时，Drizzle 的原生 Effect PostgreSQL 集成使用候选版本。首版选用稳定版 Drizzle 和受支持的 PostgreSQL 驱动，沿用 Drizzle 的查询和事务能力。数据库定义和迁移由服务端负责。 [Drizzle Effect PostgreSQL 指南](https://orm.drizzle.team/docs/connect-effect-postgres) · [Drizzle PostgreSQL 驱动](https://orm.drizzle.team/docs/get-started-postgresql)

## 跨进程契约与任务恢复

共享包用统一的契约约束通信双方，由契约提供类型及运行时校验。任务与设备的领域规则归服务端，调用方通过公开数据了解任务和设备状态。 [Effect Schema](https://effect.website/docs/v4/schema/introduction) · [依赖关系](../architecture.md#依赖关系)

进程内调度适合处理临时失败。服务重启或设备重新上线后，任务依靠持久化的等待状态、进度和执行记录接续。调研时，Effect 的持久工作流与集群接口仍在演进，跨进程调度方案另行评估。验收应覆盖命令可能已执行但结果仍未确认的场景。 [Effect 调度](https://effect.website/docs/v4/scheduling/using-schedules) · [Workflow](https://effect.website/docs/v4/api/effect/workflow/WorkflowEngine) · [首版验收](../../PRD.md#首版验收)
