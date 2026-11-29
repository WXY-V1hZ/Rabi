# 003 · 本地保存 Executor 连接凭据

## 目标

`rabi login` 获得设备授权后，在本地保存该 Executor 的连接凭据，供后续 daemon 使用。

## 起点

[设备授权](../20261121/002-device-approval.md)已验收，Server 为获批的 Executor 一次性签发连接凭据。

## 验收条件

- CLI 写入凭据后才报告绑定成功，终端输出不包含 access token。
- 凭据保存 Server 地址、Executor ID、access token 和到期时间。Linux 上文件权限为 `0600`。
- 拒绝授权或保存失败时，CLI 不报告成功。已有凭据不会被覆盖。

## 提交记录

2026-11-29 · `rabi login` 在发起设备授权前准备本地写入，领取凭据后以 `0600` 权限原子保存，再输出 Executor ID。令牌请求在共享契约与两端统一命名为 `requestAccessToken`。`pnpm check` 通过，`pnpm --filter executor test` 的 12 项测试通过。

2026-11-29 · CLI 入口统一装配 `RabiHttpClient`，授权请求与本地凭据共用同一个 Server 地址。Executor 12 项测试通过，覆盖请求目标和凭据记录地址。

## 验收结果

2026-11-29 · 用户确认验收通过。自动测试覆盖凭据内容与权限、拒绝授权、并发写入保护、CLI 对已有凭据的提示，以及中断轮询后的清理。
