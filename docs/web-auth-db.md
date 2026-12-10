# Web 登录与会话数据库设计

Rabi 在 PostgreSQL 中保存账号、OAuth 身份、登录尝试和 Web 会话。本文记录当前表结构与首版登录行为。GitHub 回调和 Web 会话校验待接入。 [架构](architecture.md#依赖关系) · [OAuth 选型](research/web-oauth.md)

## Web 登录

1. Rabi 发起 GitHub 授权前创建登录尝试。发给 GitHub 的授权请求带上 `state` 和由 `code_verifier` 生成的 PKCE challenge。Rabi 用短期 Cookie 保存随机浏览器绑定值，表中保存其摘要。从设备确认页发起时，登录尝试同时保存配对短码。
2. GitHub 回调带回授权码和 `state`。Rabi 以 `state` 查找未过期的记录，并核对 Cookie 中绑定值的摘要，确保发起授权的浏览器接收登录结果。服务端一次性取出并删除记录，再用授权码和原始 `code_verifier` 换取 GitHub access token。换码失败时，用户可重新发起登录。 [GitHub 授权流程](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#web-application-flow) · [OAuth 回调与浏览器绑定](https://www.rfc-editor.org/rfc/rfc6749.html#section-10.12)
3. GitHub access token 仅在这次回调内存中用于读取 GitHub 用户资料，读取完成后丢弃。服务端以提供方和稳定用户 ID 关联 Rabi 账号，记录本次返回的 GitHub 用户名 `provider_login`。首次登录在同一事务内创建账号、关联身份并持久化会话。同一 GitHub 身份并发首次登录时，只建立一个账号，各浏览器可以获得自己的会话。 [GitHub 用户接口](https://docs.github.com/en/rest/users/users#get-the-authenticated-user)
4. 事务提交后，Rabi 通过 Cookie 返回会话令牌。如果登录尝试带有配对短码，浏览器返回该短码对应的确认页，并展示当前账号的 GitHub 用户名。其余登录回到 Web 首页。 [设备配对契约](executor.md#配对-http-契约)

## Web 会话

- 服务端以 Cookie 中令牌的 SHA-256 摘要查找会话。有效会话从该次验证起续期七天（168 小时），浏览器的 Cookie 随之续期。验证与续期以一次数据库操作完成，并发请求按最晚的过期时间续期。退出登录时删除当前会话记录并清除 Cookie。
- 生产环境的会话 Cookie 和登录绑定 Cookie 均使用 `HttpOnly`、`Secure`、`SameSite=Lax`，仅发送给 Rabi 的 Web 主机。登录绑定 Cookie 的有效期随登录尝试设置。 [OWASP 会话 Cookie](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#cookies)

## 表结构

各表字段均无显式数据库默认值，由服务端写入。主键和唯一约束由 PostgreSQL 创建对应的索引。下文另列显式索引。 [PostgreSQL 约束](https://www.postgresql.org/docs/current/ddl-constraints.html)

### Rabi 账号 `users`

| 字段 | PostgreSQL 类型 | 可空 | 默认值 | 用途                               |
| ---- | --------------- | ---- | ------ | ---------------------------------- |
| `id` | `uuid`          | 否   | 无     | Rabi 生成的 UUID v4，即 `UserId`。 |

- 主键为 `id`。无外键、其他约束或额外索引。

### OAuth 身份 `oauth_identities`

| 字段               | PostgreSQL 类型 | 可空 | 默认值 | 用途                                                      |
| ------------------ | --------------- | ---- | ------ | --------------------------------------------------------- |
| `provider`         | `text`          | 否   | 无     | 身份提供方，首版写入 `github`。                           |
| `provider_user_id` | `text`          | 否   | 无     | 提供方的稳定用户 ID，GitHub 的数字 ID 转为十进制文本。    |
| `user_id`          | `uuid`          | 否   | 无     | 关联的 Rabi 账号。                                        |
| `provider_login`   | `text`          | 否   | 无     | 最近一次成功登录时的 GitHub 用户名，供 Web 展示当前账号。 |

- 主键为 `(provider, provider_user_id)`。`user_id` 外键引用 `users.id`，删除账号时级联删除身份。无其他唯一约束或检查约束。
- `user_id` 建普通 B-tree 索引。`provider_login` 可随登录更新。

### Web 会话 `web_sessions`

| 字段           | PostgreSQL 类型 | 可空 | 默认值 | 用途                                                      |
| -------------- | --------------- | ---- | ------ | --------------------------------------------------------- |
| `token_digest` | `bytea`         | 否   | 无     | 浏览器会话令牌的 SHA-256 摘要。令牌由 32 字节随机值生成。 |
| `user_id`      | `uuid`          | 否   | 无     | 此会话登录的 Rabi 账号。                                  |
| `expires_at`   | `timestamptz`   | 否   | 无     | 签发时或最近一次成功验证时，加七天。                      |

- 主键为 `token_digest`，检查约束要求摘要恰为 32 字节。`user_id` 外键引用 `users.id`，删除账号时级联删除会话。
- `user_id` 和 `expires_at` 各建普通 B-tree 索引，分别支持按账号处理会话和清理到期记录。

### OAuth 登录尝试 `oauth_login_attempts`

| 字段                   | PostgreSQL 类型 | 可空 | 默认值 | 用途                                                                   |
| ---------------------- | --------------- | ---- | ------ | ---------------------------------------------------------------------- |
| `state`                | `text`          | 否   | 无     | 发往 GitHub 的随机 OAuth `state`。                                     |
| `browser_nonce_digest` | `bytea`         | 否   | 无     | 随机浏览器绑定值的 SHA-256 摘要。绑定值通过短期 HttpOnly Cookie 携带。 |
| `code_verifier`        | `varchar(128)`  | 否   | 无     | 当前登录尝试用于换码的 PKCE verifier。                                 |
| `pairing_user_code`    | `varchar(8)`    | 是   | 无     | 从设备确认页开始登录时携带的短码。                                     |
| `expires_at`           | `timestamptz`   | 否   | 无     | 发起时设置为当前时间后十分钟。                                         |

- 主键为 `state`。检查约束要求 `browser_nonce_digest` 恰为 32 字节，`code_verifier` 为 43 至 128 个 PKCE 允许字符，非空的 `pairing_user_code` 为八位大写字母或数字。 [RFC 7636](https://www.rfc-editor.org/rfc/rfc7636.html#section-4.1)
- 无外键。`pairing_user_code` 用于恢复页面，用户返回时仍按设备配对契约判断短码的状态。`expires_at` 建普通 B-tree 索引供清理。

## 与设备配对的关系

账号与 OAuth 身份分表，让 Web 会话、设备和已批准的配对都引用稳定的 Rabi 账号。PostgreSQL 在同一事务内完成设备登记和消费兑换码。 [设备配对数据库设计](device-pairing-db.md)
