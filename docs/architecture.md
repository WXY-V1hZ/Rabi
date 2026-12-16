# Rabi 架构与仓库布局

Rabi 的首版设计在云端保存任务状态并推进 Agent Loop，在用户授权的设备和工作区内执行操作。Web 负责呈现任务交互和设备管理。 [产品需求](../PRD.md) · [领域术语](../GLOSSARY.md)

## 首版仓库布局

仓库使用 pnpm workspace 管理应用与共享包，各成员共用根锁文件。服务端和 Executor 的首版运行环境以 Node.js 26 LTS 为目标。下图是首版的目录规划。 [Workspace 配置](../pnpm-workspace.yaml)

```text
apps/
  server/
    src/
      handlers/
      http/
      services/
      db/
      harness/  # 规划
  web/
  executor/
packages/
  contracts/
    src/
      executor/
      user/
      shared/
vendor/
  effect/
docs/
  adr/
  database/
  design/
  research/
  standards/
```

- `apps/server` 使用 Node.js、Effect、Drizzle 和 PostgreSQL。`db` 维护数据库连接与表定义，规划中的 `harness` 负责推进 Agent Loop。
- `apps/web` 使用 React 和 Vite。首版规划包含聊天、任务进度和设备管理界面。
- `apps/executor` 使用 Node.js 和 Effect，负责设备接入、云端连接、授权工作区内的命令执行及结果回传。 [Executor 设计](design/executor.md)
- `packages/contracts` 维护 Web、Executor 与服务端的通信契约。`vendor/effect` 保存与仓库依赖版本同步的上游源码快照，供本地查阅。 [依赖版本配置](../pnpm-workspace.yaml) · [Effect 选型依据](research/effect-practices.md)

## Server 的 Effect Service

`apps/server` 的应用 Service 集中在 `src/services/`。文件名或目录名采用首字母大写的驼峰命名（PascalCase），取 Service 类名去掉 `Service` 后缀后的部分，并沿用其中的缩写大小写。

- 单文件 Service 使用 `src/services/{ServiceName}.ts`，例如 `src/services/WebAuth.ts`。
- 多文件 Service 使用 `src/services/{ServiceName}/index.ts` 作为入口，配套文件放在同一目录。

数据库接入位于 `src/db/`，服务端配置位于 `src/config.ts`。HTTP 适配代码位于 `src/handlers/` 和 `src/http/`。

Service 和路由组在所在模块装配固定的依赖。服务端入口组合路由组、共享启动配置和 HTTP 运行时。 [Effect 依赖注入规范](standards/effect-dependencies.md)

## 本地数据库

本地开发初始化和更新表结构统一使用 `drizzle-kit push`，将当前表定义直接应用到 PostgreSQL。在仓库根目录启动数据库，等 PostgreSQL 就绪后执行第二条命令。以下以 Podman 为例。 [Compose 配置](../compose.yml)

```bash
podman-compose up -d
pnpm db:push
```

数据库命令和服务端共用固定连接配置，连接本地 `127.0.0.1:5432` 上的 `rabi` 数据库。如需先查看会执行哪些 SQL，运行 `pnpm db:push --explain`。旧表或旧数据与当前设计不兼容时，重建本地开发库后再执行 `pnpm db:push`。 [初始开发协作规则](../AGENTS.md#协作规则)

## 依赖关系

服务端在 `handlers/` 中实现 HTTP 接口。每个文件对应一个 `HttpApiGroup`，文件名与组标识一致。简单流程可以直接在 handler 中处理，包括数据库读写、业务判断和响应构造。

共享包按调用方组织 HTTP 契约。Web 使用 `WebApi`（`/api/user`），Executor 使用 `ExecutorApi`（`/api/executor`）。服务端通过 `RabiApi` 聚合两者并注册路由。各客户端只需提供自身契约要求的客户端中间件。浏览器自动携带同源 Web 会话 Cookie，Executor 为需要设备认证的请求附加设备凭据。服务端负责将内部状态映射为公开数据。 [设备配对 HTTP 契约](design/executor.md#配对-http-契约)

Web 页面、登录回调和浏览器侧 API 对外使用同一来源。服务端通过 GitHub OAuth 提供 Web 登录，用 GitHub access token 在回调中确认身份，按 GitHub 的稳定用户 ID 关联 Rabi 账号，并建立该账号的 Web 会话。 [登录配置](database/web-auth-db.md#配置) · [Web 认证契约](database/web-auth-db.md#http-契约) · [设备接入流程](design/executor.md#设备接入)

Web 会话存于 PostgreSQL，浏览器通过 Cookie 携带随机会话令牌。服务端处理需要登录的请求时只读验证会话，再确定当前 Rabi 账号。会话从登录或最近一次主动续期起有效七天，到期后用户需要重新登录。 [Web 会话契约](database/web-auth-db.md#web-会话)

设备接入设计由 Executor 按 `RABI_SERVER_URL` 指定的 HTTP 或 HTTPS 地址发起配对并取得设备凭据。后续由 daemon 使用设备凭据建立 WSS 连接。服务端负责鉴权和设备在线状态，Executor 负责维持连接并回报执行结果。 [Executor 的连接与在线状态](design/executor.md#连接与在线状态)

## 云端后端与 Agent Harness

后端持有任务、聊天、设备及工作区权限，负责决定任务何时启动、等待或接续。任务状态、执行记录和恢复所需的数据由后端持久化到 PostgreSQL。后端提供工具调用能力，Agent Harness 封装模型供应商的接口，通过 `pi-ai` 调用模型，推进一次 Agent Loop，并向后端报告运行事件和停止原因。 [后端与 Harness 的职责](adr/0002-backend-owns-task-resumption.md) · [模型调用选型](adr/0003-use-pi-ai-for-model-calls.md) · [Pi 调研](research/pi-agent-core.md)

首版由一个 Node.js 进程承载后端与 Harness。HTTP 请求将工作持久化后返回，后台根据持久记录推进任务。HTTP 服务和后台推进共享进程生命周期，部署时可统一管理。进程重启后，后端从已保存的进度恢复工作。独立部署或扩缩容成为需求时，可在同一包内拆分进程入口。

设备重新上线时，后端根据已保存的执行记录决定是否接续。执行结果无法确认时，任务等待核实，并暂停依赖该结果的后续步骤。 [首版验收](../PRD.md#首版验收)

## 后续设计问题

任务状态的维护、新聊天如何选取相关历史，以及 Agent Loop 与设备执行之间的恢复位置，需要结合进程重启、设备离线和执行结果待确认的场景共同验证。 [首版验收](../PRD.md#首版验收)
