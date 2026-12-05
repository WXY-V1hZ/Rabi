# Rabi 技术栈与项目结构

首版已确定仓库布局、技术栈和模块职责。仓库已搭好基础开发环境，并开始验证 Executor 的 CLI。Harness 将使用 `pi-ai` 调用模型，由 Rabi 实现 Agent Loop。

## 开发环境现状

Rabi 以 Node.js 26 LTS 为目标。根目录通过 `packageManager` 固定 pnpm `12.23.0`，workspace 成员为 `apps/*` 和 `packages/*`，共用根锁文件。各包继承根目录的 TypeScript 基础配置。 [根包配置](../package.json) · [Workspace 配置](../pnpm-workspace.yaml) · [TypeScript 基础配置](../tsconfig.base.json)

- `apps/web` 已接入 React 和 Vite，目前可启动并构建一个最小的 Rabi 页面。 [Web 入口](../apps/web/src/main.tsx)
- `apps/server` 已安装 Effect 并提供一个 Node.js 验证入口。HTTP 服务、数据库接入和 Harness 待实现。 [Server 入口](../apps/server/src/index.ts)
- `apps/executor` 已有 Node.js 入口和 Effect CLI 命令树。`login` 用固定示例数据演示流程，其余已注册命令只打印占位信息。 [Executor 入口](../apps/executor/src/index.ts) · [CLI 命令树](../apps/executor/src/cli/index.ts)
- `packages/contracts` 已有包定义和 TypeScript 配置，共享契约待实现。 [契约包配置](../packages/contracts/package.json)
- 本地 PostgreSQL 18 的镜像、端口和数据卷在 Compose 文件中配置。 [Compose 配置](../compose.yml)

从仓库根目录安装依赖、检查代码、查看 Executor 命令帮助和启动 Web。

```bash
pnpm install --frozen-lockfile
pnpm --filter @rabi/web build
pnpm exec tsc -p apps/server/tsconfig.json
pnpm exec tsc -p apps/executor/tsconfig.json
pnpm exec oxfmt --check .
pnpm exec oxlint .
pnpm cli --help
pnpm --filter @rabi/web dev
```

当前 `pnpm exec tsc -p apps/executor/tsconfig.json` 会在 `effect@4.2.0` 的 `RpcClient.d.ts` 中报 `TS2694`。Executor 从 `@effect/platform-node` 根入口导入时，TypeScript 会沿 Cluster 模块加载 RPC 声明。该声明引用的 `globalThis.Transferable` 在当前 `ES2023` 和 Node 类型配置中缺失。将 `NodeRuntime` 和 `NodeServices` 改为分别从 `@effect/platform-node/NodeRuntime` 和 `@effect/platform-node/NodeServices` 导入，可继续使用现有 TypeScript 配置。已在临时副本中验证普通类型检查通过，CLI 帮助输出一致。 [Executor 入口](../apps/executor/src/index.ts) · [平台包根入口](../vendor/effect/packages/platform/node/src/index.ts) · [RPC 类型来源](../vendor/effect/packages/effect/src/rpc/RpcClient.ts#L937)

Oxfmt 通过 `.oxfmtrc.json` 排除 `vendor/**`。Oxlint 通过根 `.eslintignore` 跳过 `vendor/`，避免加载 Effect 上游仓库的嵌套 lint 配置。 [Oxfmt 配置](../.oxfmtrc.json) · [Oxlint 忽略规则](../.eslintignore)

## 首版仓库布局

```text
apps/
  server/
    src/
      task/
      harness/
      device/
      http/
      db/
    drizzle/
  web/
  executor/
packages/
  contracts/
    src/
      http/
      executor/
vendor/
  effect/
docs/
```

- `apps/server` 使用 Node.js 26 LTS、Effect、Drizzle、`pg` 和 PostgreSQL。`task` 管理任务和聊天，`device` 管理设备接入与执行请求。`http` 提供浏览器接口，`db` 管理数据库连接和表定义，`drizzle` 保存迁移。Agent Harness 位于 `src/harness`。
- `apps/web` 使用 React 和 Vite，通过浏览器原生 `fetch` 访问服务端，负责聊天、任务进度和设备管理。
- `apps/executor` 使用 Node.js 26 LTS 和 Effect，管理端侧连接、授权工作区中的命令执行及结果回传。
- `packages/contracts` 是共享包。用 Effect Schema 定义浏览器 HTTP 数据和端侧协议，分别导出 `@rabi/contracts/http` 和 `@rabi/contracts/executor`。
- `vendor/effect` 保存与已安装 Effect 版本对应的上游 Git subtree 快照，供本地查阅。

## 依赖关系

`web` 使用 HTTP 契约，`executor` 使用端侧协议，`server` 实现两套接口。应用之间通过各自协议通信。`server` 持有任务和设备的领域逻辑及产品状态。Agent Loop 在云端运行。共享包只包含跨进程契约。数据库行和任务内部状态由服务端转换为对外数据。

各应用按需用 `workspace:*` 声明对 `@rabi/contracts` 的依赖，`server` 已声明该依赖。根目录的 catalog 将 `effect` 和 `@effect/platform-node` 固定为 `4.2.0`。`server` 和 `executor` 通过 `catalog:` 引用 `effect`，`executor` 也以同样方式引用 `@effect/platform-node`。`vendor/effect` 保存通过 `git subtree --squash` 导入的 `effect@4.2.0` 源码快照，位于 Rabi workspace 成员范围之外。升级时同步更新 catalog、根锁文件和源码快照。 [Server 依赖](../apps/server/package.json) · [Executor 依赖](../apps/executor/package.json) · [Effect 版本配置](../pnpm-workspace.yaml)

## 服务端领域模型

领域模型按能力放在 `server` 内。例如，`task/domain.ts` 定义任务状态和继续执行的条件，`task/resume-task.ts` 负责读取记录、调用规则、触发后续操作和保存结果。设备与工作区规则放在 `device`。领域规则通过普通 TypeScript 类型和纯函数表达，HTTP、数据库和端侧连接由调用它们的模块管理。

例如，设备重新上线时，领域规则根据该任务最后一次执行的记录，判断下一步是继续执行还是等待核实结果。这个判断可以用任务和执行记录直接测试。

## 云端后端与 Agent Harness

云端包含后端模块和 Agent Harness 模块。后端持有 Task、Chat、设备与工作区权限，并决定何时启动、等待或接续任务。后端把任务进度和执行请求、结果及恢复所需数据保存在 PostgreSQL。

Harness 接收一次运行所需的模型配置、输入和可用工具，通过 `@earendil-works/pi-ai` 调用模型，组织工具请求和结果回填，并输出运行事件与停止原因。后端提供工具调用能力并调度后续运行。Pi 的类型属于 Harness 的实现。见[运行职责决策](adr/0002-backend-owns-task-resumption.md)和[Agent Loop 实现决策](adr/0003-use-pi-ai-for-model-calls.md)。

产品要求覆盖云端进程重启、设备离线后重新上线，以及命令执行结果暂时无法确认的情况。具体运行机制见后续研究。模型接口资料见 [Pi 包与 Agent Harness 调研](research/pi-agent-core.md)。

## Effect 的进程边界

`server` 和 `executor` 分别在进程入口组装 Layer，按各自的生命周期管理连接池、网络连接和子进程。Drizzle 使用稳定渠道，数据库实现通过 `Effect.tryPromise` 处理查询与事务的失败。

## 设备接入

设备接入设计采用 HTTPS 配对。Executor 的 CLI 领取设备凭据，daemon 使用凭据建立 WSS 连接，server 根据连接状态提供设备在线信息。接入流程、进程托管和验收见 [Executor 设计](executor.md)。

## 服务端运行结构

首版把 Agent Harness 放在 `apps/server/src/harness`，由一个 Node.js 进程承载后端和 Harness。HTTP 请求将工作写入 PostgreSQL 后返回。后台推进按应用的生命周期运行，从持久化记录恢复可执行工作，并通过进程内接口调用 Harness。后端提供运行输入和工具调用能力，接收运行事件与停止原因。

这个安排减少首版需要部署和联调的进程。服务重启会同时影响 HTTP 和后台推进，任务通过 PostgreSQL 保留进度。以后需要独立部署或扩容时，HTTP 与后台推进可以在同一 workspace 包里使用两个进程入口。

## 后续研究

将任务上下文的生成与维护、Agent Loop 的恢复位置、工具派发与结果记录，以及设备上线后如何调度，作为一组问题统一研究。以 [PRD](../PRD.md) 中的进程重启、设备离线和执行结果待核实场景检验方案。

浏览器 HTTP 服务的实现方式在对应功能的设计阶段决定。相关依据见 [Effect 与 pnpm 调研笔记](research/effect-practices.md)。
