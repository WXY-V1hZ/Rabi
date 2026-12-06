# Executor 目录结构建议

首版保留一个私有 workspace 包 `@rabi/executor` 和一个命令入口 `rabi`。`login`、`restart`、`stop`、`status` 是执行完即退出的命令。`daemon` 子命令以前台进程运行，由 `systemd --user` 单独启动。CLI 和 daemon 随同一个包交付，各自在进程中获取所需依赖，通过当前操作系统账号下的设备凭据文件衔接。出现独立安装、发布节奏或运行环境需求时，再评估拆包。 [Executor 设计](../executor.md) · [仓库布局](../architecture.md#首版仓库布局)

当前 CLI 使用 `src/index.ts` 和 `src/cli/index.ts`，在 `src/config.ts` 和 `src/api.ts` 定义配置和 HTTP 客户端，并在 `src/cli/services/CredentialStore.ts` 读取和原子保存设备凭据。下文给出职责划分和后续目录建议。 [Executor 入口](../../apps/executor/src/index.ts) · [CLI 命令树](../../apps/executor/src/cli/index.ts) · [凭据存储](../../apps/executor/src/cli/services/CredentialStore.ts)

## 推荐布局

```text
apps/executor/
  src/
    index.ts                # rabi 的 Node.js 入口
    config.ts               # 服务端地址与本机配置
    api.ts                  # 生成 Executor HTTP 客户端
    cli/
      index.ts              # 参数、帮助、子命令绑定
      login.ts              # HTTPS 配对、保存凭据、请求启动
      status.ts             # 汇总接入、进程和连接状态
      systemd.ts            # systemctl --user 调用
      services/
        Browser.ts          # 打开默认浏览器
    daemon/
      run.ts                # 读取凭据、运行连接循环、决定是否重连
      connect.ts            # 一次 WSS 会话、握手和协议错误转换
    credentials/
      store.ts              # 凭据路径、读取与原子写入
  systemd/
    rabi.service            # 用户服务单元，执行 rabi daemon
  test/                     # CLI、连接与进程集成测试
```

- **依赖方向。** `src/index.ts` 运行 `cli/index.ts` 定义的命令树。后续由 `daemon` 子命令调用 `daemon/run.ts`。CLI 通过 `cli/systemd.ts` 启动、停止或查询用户服务。`rabi restart` 可调用 `systemctl --user restart rabi.service`，服务停止时也会启动。Daemon 由 systemd 托管并直接运行其连接循环。接入 daemon 时可将现有凭据存储移到 `credentials/store.ts`，供 CLI 和 daemon 复用。`status` 分别展示本地进程状态和连接状态。连接状态的具体来源随状态接口确定。 [Executor 设计](../executor.md#凭据与进程) · [systemctl restart](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html#restart%20PATTERN%E2%80%A6)
- **按职责命名。** 目录和多词文件名沿用仓库的小写与 kebab-case。服务定义和初始实现可以放在同一个职责模块中，等模块独立演进时再拆文件。随当前实施阶段新增文件，执行请求和结果回传进入开发时再添加 `daemon/execution/`。 [仓库布局](../architecture.md#首版仓库布局) · [任务接续 ADR](../adr/0002-backend-owns-task-resumption.md)
- **跨包契约。** 配对 HTTP 契约从 `@rabi/contracts` 根入口导入，后续 WSS 消息也归共享契约包。应用以 `workspace:*` 声明依赖，由 `packages/contracts` 用 `exports` 声明公开入口。凭据文件格式与 systemd 状态转换留在 executor。 [Rabi 依赖关系](../architecture.md#依赖关系) · [pnpm Workspace](https://pnpm.io/workspaces/) · [Node.js 包入口](https://nodejs.org/api/packages.html#package-entry-points)

## Effect 4 的应用边界

- 仓库固定在 Effect `4.2.0`。这一版通过 `effect/cli` 提供 `Command.withSubcommands`、`Command.run` 和可传入参数数组的 `Command.runWith`。命令树集中在 `cli/index.ts`，`login.ts` 和后续的 `daemon/run.ts` 导出可直接运行和测试的 Effect。`effect/cli` 和 `NodeRuntime` 的参考文档均标为 `unstable`。 [固定版本的 CLI 示例](../../vendor/effect/ai-docs/src/70_cli/10_basics.ts) · [Effect Command](https://effect.website/docs/v4/api/effect/cli/Command) · [NodeRuntime](https://effect.website/docs/v4/api/platform-node/NodeRuntime)
- `src/index.ts` 提供公共 Node 平台服务，并调用 `NodeRuntime.runMain`。`login` 子命令通过 `Command.provide` 装配 `ExecutorConfig`、`ApiClient`、`Browser` 和 `CredentialStore`，在配对期间用 `Effect.forkChild` 并行尝试打开默认浏览器。需要替换的 I/O 能力可用 `Context.Service` 与 `Layer` 建模，例如凭据存储和连接建立。参数转换等纯逻辑用普通 TypeScript 函数。 [CLI 命令树](../../apps/executor/src/cli/index.ts) · [登录流程](../../apps/executor/src/cli/login.ts) · [Effect Services](https://effect.website/docs/v4/requirements-management/services) · [Effect Layers](https://effect.website/docs/v4/requirements-management/layers)
- `daemon/run.ts` 用每次连接自己的 `Scope` 管理 WSS。连接结束后释放资源，再按策略退避重试。`daemon/connect.ts` 把握手拒绝与临时网络失败转换成可区分的结果。验证所选 WebSocket 适配器可识别 HTTP `401`。如果 systemd 配置了失败自动重启，为凭据拒绝选择与 `RestartPreventExitStatus=` 匹配的退出状态，使停止重连的行为贯穿到进程托管层。 [Effect Scope](https://effect.website/docs/v4/resource-management/scope) · [Effect Schedules](https://effect.website/docs/v4/scheduling/using-schedules) · [systemd.service](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)

## TypeScript 与验证

- 保留现有 ESM、`NodeNext` 和 `noEmit` 开发配置。通过 Node 直接执行源码时，包内相对导入使用 `.ts` 扩展名，纯类型使用 `import type`，类型检查单独运行 `tsc -p apps/executor/tsconfig.json`。跨包解析走 workspace 和 `exports`。Node 原生类型擦除忽略 `tsconfig.json`，因此依赖 `paths` 的别名在运行时需要额外解析机制。 [Executor tsconfig](../../apps/executor/tsconfig.json) · [Node.js TypeScript](https://nodejs.org/api/typescript.html) · [TypeScript 模块解析](https://www.typescriptlang.org/docs/handbook/modules/reference.html#paths-should-not-point-to-monorepo-packages-or-node_modules-packages)
- 需要安装 `rabi` 时，推荐让 `bin.rabi` 指向含 Node shebang 的构建产物，并让 systemd 使用其稳定安装路径。用实际交付的产物验证 `@rabi/contracts` 的运行时解析。 [npm package.json 的 bin 字段](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#bin) · [Node.js TypeScript 依赖限制](https://nodejs.org/api/typescript.html#type-stripping-in-dependencies)
- WSS 实现可在现有命令入口上加入 `daemon/run.ts` 和 `daemon/connect.ts`，并复用凭据存储。用 `Command.runWith` 验证 `--help` 可在没有凭据和网络的环境中运行。用可替换的连接实现与 `TestClock` 验证退避和凭据拒绝，再通过真实进程验证 `SIGTERM` 会关闭连接。 [Executor 实现顺序](../executor.md#实现顺序与验收) · [Effect Command](https://effect.website/docs/v4/api/effect/cli/Command) · [Effect TestClock](https://effect.website/docs/v4/testing/testclock) · [NodeRuntime](https://effect.website/docs/v4/api/platform-node/NodeRuntime)
