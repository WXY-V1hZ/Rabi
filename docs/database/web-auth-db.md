# Web 登录与会话数据库设计

Rabi 在 PostgreSQL 中保存账号、登录尝试和 Web 会话。每个 Rabi 账号记录一个 OAuth 身份。 [架构](../architecture.md#依赖关系) · [OAuth 选型](../research/web-oauth.md)

## 配置

GitHub 登录需要同时配置 `RABI_GITHUB_CLIENT_ID` 和 `RABI_GITHUB_CLIENT_SECRET`。把两项凭据写入仓库根目录的 `.env`，在根目录运行 `node --env-file=.env apps/server/src/index.ts` 启动服务端。

本地 Web 来源固定为 `http://localhost:3000`，在 GitHub OAuth App 中登记 `http://localhost:3000/api/user/auth/github/callback`。另开终端运行 `pnpm --filter @rabi/web dev`。Web 开发服务器将 `/api` 请求代理到 `127.0.0.1:3001`。部署时，在服务端固定配置中设置 HTTPS 公共来源，并在 GitHub 中登记该来源下的相同回调路径。 [本地数据库](../architecture.md#本地数据库)

## Web 登录

1. Rabi 发起 GitHub 授权前创建登录尝试，将提供方记录为 `github`。发给 GitHub 的授权请求带上 `state` 和由 `code_verifier` 生成的 PKCE challenge。Rabi 用短期 Cookie 保存随机浏览器绑定值，表中保存其摘要。从设备确认页发起时，登录尝试同时保存配对短码。
2. GitHub 回调带回授权码和 `state`。服务端在一次操作中校验 `state`、回调端点对应的提供方、Cookie 中浏览器绑定值的摘要和有效期，取出并删除匹配的记录，再用授权码和原始 `code_verifier` 换取 GitHub access token。换码失败时，用户可重新发起登录。 [GitHub 授权流程](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#web-application-flow) · [OAuth 回调与浏览器绑定](https://www.rfc-editor.org/rfc/rfc6749.html#section-10.12) · [多提供方回调校验](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.4.2)
3. GitHub access token 仅在这次回调内存中用于读取 GitHub 用户资料，读取完成后丢弃。服务端以提供方和稳定用户 ID 查找 Rabi 账号，将本次返回的 GitHub 用户名 `login` 保存为 `provider_username`。首次登录在同一事务内创建账号并持久化会话。同一 GitHub 身份并发首次登录时，只建立一个账号，各浏览器可以获得自己的会话。 [GitHub 用户接口](https://docs.github.com/en/rest/users/users#get-the-authenticated-user)
4. 事务提交后，Rabi 通过 Cookie 返回会话令牌。有配对短码时，服务端将浏览器重定向到对应的设备确认页。确认页按首版设计通过账号接口获取当前账号的 GitHub 用户名。其余登录回到 Web 首页。 [设备配对契约](../design/executor.md#配对-http-契约)

## Web 会话

- 服务端以 Cookie 中令牌的 SHA-256 摘要查找会话。普通鉴权只读会话记录。会话自签发或最近一次成功调用 `POST /renew` 起有效七天（168 小时）。续期在一次数据库操作中校验会话有效期并延长会话，浏览器的 Cookie 随之续期。并发续期取最晚的过期时间。退出登录时删除当前会话记录并清除 Cookie。
- 生产环境的会话 Cookie 和登录绑定 Cookie 均使用 `HttpOnly`、`Secure`、`SameSite=Lax`，仅发送给 Rabi 的 Web 主机。登录绑定 Cookie 的有效期随登录尝试设置。 [OWASP 会话 Cookie](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#cookies)

## HTTP 契约

以下端点使用 `/api/user/auth` 前缀。

| 端点                   | 请求与响应                                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /github/login`    | 浏览器导航入口。可带 `userCode`，格式错误时返回空响应 `400`。GitHub 凭据未配置时返回空响应 `503`。发起成功时设置登录绑定 Cookie，以 `302` 跳转到 GitHub。 |
| `GET /github/callback` | 接收 GitHub 的 `state` 和授权结果。成功时设置 Web 会话 Cookie，以 `302` 返回设备确认页或首页。OAuth 流程失败时同样以 `302` 返回 Web 页面。                |
| `GET /account`         | 有效会话返回 `200` 和 Rabi 账号资料，例如 `{ "provider": "github", "providerUsername": "octocat" }`。会话缺失或失效时返回空响应 `401`。                   |
| `POST /renew`          | 续期当前 Web 会话并更新 Cookie，返回空响应 `204`。会话缺失或失效时返回空响应 `401`。                                                                      |
| `POST /logout`         | 撤销当前浏览器的 Web 会话，清除会话 Cookie 并返回 `204`。会话缺失或失效时也清除 Cookie 并返回 `204`。请求带有不同来源的 `Origin` 时返回空响应 `403`。     |

回调失败时在回跳地址附上 `loginError`。用户拒绝授权时为 `cancelled`，登录尝试无效或过期时为 `invalid_attempt`，GitHub 换码或读取用户资料遇到服务异常时为 `unavailable`。只有通过登录尝试校验，才可使用其中保存的短码回到 `/device/auth?userCode=…`。其余情况回到 `/`。

## 验证

按项目测试规范启动 PostgreSQL 后，可用 `pnpm --filter @rabi/server test tests/integration/webAuth.test.ts` 单独运行 Web 登录集成测试。测试启动服务端、替换 GitHub 响应，并在 PostgreSQL 中创建和清理独立测试库。用例也验证未配置 GitHub 凭据时返回 `503` 且不创建登录尝试，以及 GitHub 回调不消费其他提供方的登录尝试。用 `RABI_TEST_DATABASE_URL` 可指定其他测试实例，连接账号需要建库权限。 [Server 测试规范](../standards/tests.md#server-测试)

## 表结构

各表字段均无显式数据库默认值，由服务端写入。主键和唯一约束由 PostgreSQL 创建对应的索引。下文另列显式索引。 [PostgreSQL 约束](https://www.postgresql.org/docs/current/ddl-constraints.html)

### Rabi 账号 `users`

| 字段                | PostgreSQL 类型 | 可空 | 默认值 | 用途                                                    |
| ------------------- | --------------- | ---- | ------ | ------------------------------------------------------- |
| `id`                | `uuid`          | 否   | 无     | Rabi 生成的 UUID v4，即 `UserId`。                      |
| `provider`          | `text`          | 否   | 无     | 身份提供方，首版写入 `github`。                         |
| `provider_user_id`  | `text`          | 否   | 无     | 提供方的稳定用户 ID，GitHub 的数字 ID 转为十进制文本。  |
| `provider_username` | `text`          | 否   | 无     | 最近一次成功登录时的提供方用户名，供 Web 展示当前账号。 |

- 主键为 `id`。`(provider, provider_user_id)` 有组合唯一约束。无外键、其他检查约束或额外索引。

### Web 会话 `web_sessions`

| 字段           | PostgreSQL 类型 | 可空 | 默认值 | 用途                                                      |
| -------------- | --------------- | ---- | ------ | --------------------------------------------------------- |
| `token_digest` | `bytea`         | 否   | 无     | 浏览器会话令牌的 SHA-256 摘要。令牌由 32 字节随机值生成。 |
| `user_id`      | `uuid`          | 否   | 无     | 此会话登录的 Rabi 账号。                                  |
| `expires_at`   | `timestamptz`   | 否   | 无     | 签发时或最近一次成功续期时，加七天。                      |

- 主键为 `token_digest`，检查约束要求摘要恰为 32 字节。`user_id` 外键引用 `users.id`，删除账号时级联删除会话。
- `user_id` 和 `expires_at` 各建普通 B-tree 索引，分别支持按账号处理会话和清理到期记录。

### OAuth 登录尝试 `oauth_login_attempts`

| 字段                   | PostgreSQL 类型 | 可空 | 默认值 | 用途                                                                   |
| ---------------------- | --------------- | ---- | ------ | ---------------------------------------------------------------------- |
| `state`                | `text`          | 否   | 无     | 发往提供方的随机 OAuth `state`。                                       |
| `provider`             | `text`          | 否   | 无     | 发起授权时选定的 OAuth 提供方，回调必须与之匹配。                      |
| `browser_nonce_digest` | `bytea`         | 否   | 无     | 随机浏览器绑定值的 SHA-256 摘要。绑定值通过短期 HttpOnly Cookie 携带。 |
| `code_verifier`        | `varchar(128)`  | 否   | 无     | 当前登录尝试用于换码的 PKCE verifier。                                 |
| `pairing_user_code`    | `varchar(8)`    | 是   | 无     | 从设备确认页开始登录时携带的短码。                                     |
| `expires_at`           | `timestamptz`   | 否   | 无     | 发起时设置为当前时间后十分钟。                                         |

- 主键为 `state`。检查约束要求 `browser_nonce_digest` 恰为 32 字节，`code_verifier` 为 43 至 128 个 PKCE 允许字符，非空的 `pairing_user_code` 为八位大写字母或数字。 [RFC 7636](https://www.rfc-editor.org/rfc/rfc7636.html#section-4.1)
- 无外键。`pairing_user_code` 用于恢复页面，用户返回时仍按设备配对契约判断短码的状态。`expires_at` 建普通 B-tree 索引供清理。

## 与设备配对的关系

Web 会话、设备和已批准的配对都以 `users.id` 引用稳定的 Rabi 账号。PostgreSQL 在同一事务内完成设备登记和消费兑换码。 [设备配对数据库设计](device-pairing-db.md)
