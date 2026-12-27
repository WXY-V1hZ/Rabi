# Web 服务端状态管理规范

Web 使用 TanStack Query v5 管理服务端状态。具体的会话检查、设备配对和异常恢复行为以 [Web 登录与设备确认页](../design/web-auth.md) 为准。

## 功能组织

- 顶层按业务功能组织，功能内部按技术职责划分。认证、设备等功能各自拥有页面、专用组件、查询与变更定义。路由和运行时装配留在应用层。仅在有实际复用时提取跨功能组件。
- 功能内部用 `pages` 组织路由页面，用 `components` 组织功能组件，查询和变更分别放入 `queries.ts` 和 `mutations.ts`。按需创建，不为未开发功能预建目录。

## 虚拟文件路由与代码分割

- 用 [虚拟文件路由](https://tanstack.com/router/latest/docs/routing/virtual-file-routes) 集中声明公开路径、父子关系和入口文件。路径相对插件配置的路由目录解析。业务页面在同一文件导出 `Route`、定义参数校验和页面入口，组件直接使用该路由提供的类型化 Hook。只有共享布局或访问控制等独立职责才单独建路由模块。
- 受保护页面挂在无路径鉴权层下。内部路由 ID 与公开 URL 分开，导航和登录回跳只使用公开地址。同一路径下相互独立的页面用无组件路径分组、索引页和子路径表达，避免意外嵌套渲染。
- Vite 中 Router 插件先于 React 插件，启用[自动代码分割](https://tanstack.com/router/latest/docs/guide/automatic-code-splitting)。路由入口正常引用页面组件，由插件拆分。页面组件保持模块私有，避免额外导出阻止拆分。
- 应用与测试共用生成路由树。新增或调整路由后通过 Web 开发服务器或 Vite 构建刷新生成文件，随路由改动提交。生成文件不手改，不参与格式化和 Lint。验收时核对公开地址、鉴权、参数、回跳和生产构建分包。

## 状态归属

- Effect 负责 API 访问、契约编解码、业务操作组合与类型化错误。TanStack Query 管理服务端数据、请求状态、缓存和同步。同一请求只在一层配置重试，避免叠加等待和重复提交。
- 浏览器应用使用稳定的 QueryClient 实例。Router Context 和 QueryClientProvider 共享该实例。路由鉴权、数据预取和组件订阅使用同一份查询定义。
- Router 负责访问控制、导航和加载顺序。通过鉴权的账号由父路由提供给子路由，作为本次确认操作的身份依据。普通页面数据由组件直接订阅 Query 缓存。
- React 保存输入、草稿和临时交互状态。加载、错误、提交状态从查询或变更结果派生。草稿以服务端数据为初值，后台刷新不得覆盖用户编辑。账号或操作对象变化时重建相关表单并清除上一次操作的错误。

## 按业务语义选择 API

| 场景                             | 选择                | 使用条件                                                                                       |
| -------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------- |
| 页面订阅读取结果                 | `useQuery`          | 默认方式。查询依赖就绪后再挂载或启用                                                           |
| 页面交由 Suspense 管理首次加载   | `useSuspenseQuery`  | 已提供加载与错误边界，且无需条件启用或请求取消                                                 |
| 访问控制或必须等待有效结果的流程 | `queryClient.query` | 等待满足新鲜度要求的数据。必须重新检查时设 `staleTime: 0`                                      |
| 路由加载时准备业务数据           | `queryClient.query` | 仅需确保有数据时，本次调用设 `staleTime: "static"`。已有数据可直接复用，不能用于判断会话有效性 |
| 可选预取                         | `queryClient.query` | 显式处理 Promise 拒绝，预取失败不阻断导航，不触发批准等业务操作                                |
| 用户主动变更服务端状态           | `useMutation`       | 默认用 `mutate`。调用方需要等待结果编排后续操作时用 `mutateAsync` 并处理拒绝                   |

命令式查询遵循当前版本的 [QueryClient API](https://tanstack.com/query/latest/docs/framework/react/reference/classes/QueryClient)。Web 通过类型感知的 `typescript/no-deprecated` 规则检查弃用调用。

设备配对预览虽然使用 POST，仍按查询管理。批准设备配对属于变更。OAuth 跳转使用浏览器导航。

## 查询定义与缓存隔离

- 在所属功能内用 [queryOptions](https://tanstack.com/query/latest/docs/framework/react/guides/query-options) 聚合查询键、请求和共享策略。提取变更配置时使用 [mutationOptions](https://tanstack.com/query/latest/docs/framework/react/reference/functions/mutationOptions)。页面导航、提示和表单恢复留在使用处。跨页面复用同一业务定义，避免按组件复制配置。
- [查询键](https://tanstack.com/query/latest/docs/framework/react/guides/query-keys)使用可序列化数组，按资源和查询范围组织。包含影响结果的规范化参数，账号相关数据包含稳定的 Rabi 账号标识。相同键对应相同的数据含义和结构。禁止放入会话令牌或设备凭据。
- 当前账号查询用于发现身份，使用独立的会话查询键。每次进入受保护页面时重新检查，子组件直接读取路由上下文。鉴权失败时不得使用上次成功的数据放行。可选预取不能代替正式导航的会话检查。
- 退出或确认账号切换时，停止旧账号的查询并清理相关私有缓存，重新评估路由访问权限。禁止把旧账号或旧配对码的结果作为新操作的占位数据。
- 分别依据可接受的数据陈旧程度和离开页面后的复用需求选择 `staleTime` 与 `gcTime`。缓存回收不保证下一次挂载时没有旧数据。需要强制重新确认时显式清除旧结果或发起新查询，并等待完成后才允许提交。

## 请求与恢复

- 查询函数在 Effect 运行边界传递 TanStack Query 的 [AbortSignal](https://tanstack.com/query/latest/docs/framework/react/guides/query-cancellation)。取消沿中断传播，不显示为业务失败。离开页面不能保证已发送的变更被撤销。
- 遵循 [Effect 错误处理规范](effect-errors.md)。正常缺省可用 Option，预期失败保留错误标签。Promise 拒绝值经类型守卫确认后再分类，未知错误保留通用恢复入口。会话检查的未登录结果与服务异常分开处理。
- 仅对可安全重复的临时失败启用有限重试。鉴权失败和业务拒绝不自动重试。要求手动恢复的操作应同时检查[网络模式](https://tanstack.com/query/latest/docs/framework/react/guides/network-mode)、自动重试和重新聚焦或联网时的刷新。仅设置 `retry: false` 仍可能使离线发起的操作暂停并在联网后首次执行。
- 变更执行时传入本次确认的参数，提交期间阻止重复操作。需要延长提交状态的失效或刷新在 Hook 配置的回调中返回 Promise。仅对当前页面有效的导航和恢复使用组件渲染或本次提交的回调，恢复期间禁止再次确认。普通数据变更按影响范围更新或失效查询。身份变化时重新运行路由鉴权，并重新确认受影响的数据，即使刷新后账号标识相同也不能跳过。
- 涉及账号或操作对象切换时，迟到的请求结果及回调不得覆盖新页面、触发错误导航或自动重复提交。

## 验收

按[测试规范](tests.md)为每个测试创建独立的 QueryClient，路由和组件共享该实例。通过用户操作、请求记录及界面结果验证同一次导航不重复查询、再次导航重新鉴权、切换对象时取消旧查询、失败后手动恢复、账号隔离及禁止重复提交。涉及重试、离线恢复或缓存生命周期时，保留待验证的生产策略。
