这次重构，我希望你重点建立一个认知：

**随着项目规模增长，我们应该控制的是开发者需要同时理解的复杂度。深模块负责隐藏业务复杂度，Effect 负责接管通用的技术复杂度。**

这两件事结合起来，才能有效控制项目的熵增。

我们沿着一次 `rabi login`，从设备配对一直看到后台服务断线重连。

## 一、先建立整体认知

```mermaid
sequenceDiagram
    actor U as 用户
    participant CLI as Executor CLI
    participant API as Server Handler
    participant P as DevicePairing
    participant DB as PostgreSQL
    participant Web as Web
    participant D as Daemon

    U->>CLI: rabi login
    CLI->>API: 申请配对
    API->>P: start()
    P->>DB: 创建配对记录
    P-->>CLI: 配对信息

    par 用户授权
        CLI->>Web: 打开授权页面
        U->>Web: 确认添加设备
        Web->>API: 提交授权
        API->>P: approve()
        P->>DB: 确认配对
    and CLI 轮询
        loop Effect.repeat
            CLI->>API: 请求设备凭据
            API->>P: exchange()
            P->>DB: 检查配对状态
            P-->>CLI: pending 或 ok
        end
    end

    CLI->>CLI: 保存设备凭据
    CLI->>D: 重启后台服务

    loop Effect.retry
        D->>API: 建立 WebSocket 连接
        API-->>D: 连接建立或失败
        Note over D: 根据失败原因决定是否重连
    end
```

这次重构主要调整了四个地方。

| 模块                            | 负责解决的问题             |
| ------------------------------- | -------------------------- |
| DevicePairing、DeviceManagement | 隐藏业务内部的复杂度       |
| DatabaseUnavailable             | 统一数据库错误的分类与传播 |
| awaitApproval                   | 使用 Effect 管理配对轮询   |
| reconnectPolicy                 | 使用 Effect 管理断线重连   |

我们依次来看。

---

## 二、深模块是怎么设计的

这是我认为这次重构中最值得你关注的部分。

### 1. 从 Handler 开始阅读

打开 [executorAuth.ts](/home/v1hz/Projects/Rabi/apps/server/src/handlers/executorAuth.ts#L8)。

现在核心代码只剩下这几行：

```ts
const pairing = yield * DevicePairing;

return handlers.handleAll({
  pair: ({ payload }) => pairing.start(payload.deviceName).pipe(databaseResponse),

  token: ({ payload }) => pairing.exchange(payload.deviceCode).pipe(databaseResponse),

  // ...
});
```

你可以先停在这里思考一下。

假如现在让你维护这个接口，你需要知道哪些事情？

- 申请配对需要传入设备名称。
- 兑换凭据需要传入设备配对码。
- 数据库暂不可用时需要转换成 HTTP 响应。

至于下面这些事情，你完全可以暂时不知道：

- 配对码如何生成。
- 配对码发生碰撞怎么办。
- 数据库保存明文还是摘要。
- 如何防止两个请求同时兑换凭据。
- 如何处理配对过期。
- 如何保证设备创建与配对码失效的原子性。

这些知识全部被封装进了 `DevicePairing`。

这就是深模块的价值。

### 2. 深模块到底深在哪里

打开 [DevicePairing.ts](/home/v1hz/Projects/Rabi/apps/server/src/services/DevicePairing.ts#L20)。

可以把它理解成下面这个结构。

```mermaid
flowchart TB
    A[HTTP Handler] --> B

    subgraph B[DevicePairing]
        direction TB
        C["公共接口<br/>start · exchange · 查询 · approve"]
        C --> D[配对码生成与冲突处理]
        C --> E[配对有效期判断]
        C --> F[并发控制与行锁]
        C --> G[事务一致性]
        C --> H[设备凭据生成与摘要]
        C --> I[授权与重复兑换规则]
    end

    B --> J[(PostgreSQL)]
```

对外提供少量容易理解的业务操作，对内隐藏大量实现细节。

**模块深度可以用一个非严格的概念来理解。**

> 模块深度 ≈ 模块隐藏的复杂度 ÷ 使用模块所需理解的复杂度

模块内部即使有两百行代码，只要调用者能够通过一个简单的接口正确使用它，它仍然可以是一个很好的深模块。

反过来，一个只有十行代码的模块，如果调用者必须理解它内部的所有细节才能正确调用，它就很浅。

### 3. 看一个最典型的例子

打开 [DevicePairing.exchange](/home/v1hz/Projects/Rabi/apps/server/src/services/DevicePairing.ts#L77)。

从调用者的角度，只有一个操作。

```ts
yield * pairing.exchange(deviceCode);
```

但其内部实际上需要完成：

```mermaid
flowchart TD
    A[收到设备配对码] --> B[计算摘要]
    B --> C[开启事务]
    C --> D[锁定配对记录]
    D --> E{配对仍然有效?}
    E -->|否| F[PairingUnavailable]
    E -->|是| G{用户已授权?}
    G -->|否| H[返回 pending]
    G -->|是| I[生成设备凭据]
    I --> J[创建设备记录]
    J --> K[使配对码失效]
    K --> L[提交事务]
    L --> M[返回设备凭据]
```

这里尤其值得看一下内部的 [lockActivePairing](/home/v1hz/Projects/Rabi/apps/server/src/services/DevicePairing.ts#L24)。

它统一处理了获取行锁、检查记录、锁定后重新判断有效期等操作。

假如以后我们调整配对的并发控制策略，调用者依然只需要写：

```ts
yield * pairing.exchange(deviceCode);
```

其他模块不需要跟着修改。

**一个地方发生变化时，需要同时修改的其他地方越少，项目越容易长期维护。**

### 4. 为什么没有再拆成十几个 Service？

我们当然还能继续拆分：

```text
PairingCodeGenerator
PairingValidator
PairingRepository
PairingLockService
PairingExpirationService
DeviceTokenGenerator
DeviceRegistrationService
```

但这样做很容易产生大量浅模块。

原来阅读一个完整业务操作只需要打开一个文件，拆分后可能需要在七个文件之间跳转，还要理解它们的依赖和调用顺序。

这次选择的边界是：

| 模块                                                                                      | 隐藏的业务知识                     |
| ----------------------------------------------------------------------------------------- | ---------------------------------- |
| [DevicePairing](/home/v1hz/Projects/Rabi/apps/server/src/services/DevicePairing.ts)       | 一台设备如何完成配对并获得凭据     |
| [DeviceManagement](/home/v1hz/Projects/Rabi/apps/server/src/services/DeviceManagement.ts) | 用户如何查看、管理和移除自己的设备 |
| [DeviceAuth](/home/v1hz/Projects/Rabi/apps/server/src/services/DeviceAuth.ts)             | 如何通过设备凭据确认设备身份       |
| [WebAuth](/home/v1hz/Projects/Rabi/apps/server/src/services/WebAuth.ts)                   | 如何确认 Web 用户身份              |

这些模块分别拥有相对独立的业务知识。

至于行锁这样的细节，目前留在 `DevicePairing` 内部就很好。

这里也需要修正一个容易产生的误解。我们应该优先追求深模块，但浅模块仍然有合理的存在场景，例如非常薄的 HTTP Handler，它承担了明确的协议适配职责。

---

## 三、Effect 如何简化错误处理

接下来我们看第二个重点。

一个项目逐渐复杂以后，错误处理往往比正常业务逻辑更容易失控。

例如数据库发生异常，可能产生一系列问题。

- 每个 Service 都需要判断数据库异常吗？
- 每个 Handler 都需要写异常转换吗？
- 数据库连接失败是否意味着用户没有权限？
- 数据库故障是否意味着设备凭据已经失效？
- 所有错误都应该自动重试吗？

这次重构建立了一条明确的错误传播路径。

### 1. 在最了解错误的地方进行分类

打开 [db/errors.ts](/home/v1hz/Projects/Rabi/apps/server/src/db/errors.ts#L4)。

首先定义一个带有明确语义的错误。

```ts
export class DatabaseUnavailable extends Data.TaggedError("DatabaseUnavailable")<{
  cause: SqlError.SqlError;
}> {}
```

接下来，`databaseFailure` 负责识别底层 SQL 和 Drizzle 错误。

核心逻辑可以简化理解为：

```ts
if (cause.isRetryable) {
  return Effect.fail(new DatabaseUnavailable({ cause }));
}

return Effect.die(error);
```

这里利用了 Effect SQL 已经提供的错误分类能力 `isRetryable`。

我们无需在每个业务模块中自行维护 PostgreSQL 错误码列表。

当前项目对错误进行了这样的区分。

| 错误               | 类型                 | 处理方式                  |
| ------------------ | -------------------- | ------------------------- |
| 配对已经失效       | 可预期业务错误       | `PairingUnavailable`      |
| 设备凭据无效       | 可预期业务错误       | `InvalidDeviceCredential` |
| 数据库暂时不可用   | 可识别的基础设施错误 | `DatabaseUnavailable`     |
| 未预期的数据库异常 | Defect               | `Effect.die`              |

这里的关键在于 `Effect.fail` 和 `Effect.die` 的区别。

- `Effect.fail` 进入类型化错误通道，调用者可以明确处理。
- `Effect.die` 表示当前程序没有设计对应的正常恢复路径，交由缺陷处理机制处理。

这样就不会为了让所有代码都能够继续执行，而把未知异常误判成某个业务结果。

### 2. 让错误沿着调用链自然传播

重新回到 [DevicePairing.ts](/home/v1hz/Projects/Rabi/apps/server/src/services/DevicePairing.ts#L115)。

```ts
Effect.catchTags({
  EffectDrizzleQueryError: databaseFailure,
  SqlError: databaseFailure,
});
```

业务模块只负责把自己遇到的数据库错误交给统一的分类函数。

分类完成之后，Effect 会沿着 `yield*` 调用链传播失败。

你不需要在每一层都写：

```ts
try {
  // ...
} catch (error) {
  // 判断错误类型
  // 转换错误
  // 再次抛出
}
```

理解这个机制的关键是 Effect 的三个类型参数。

```ts
Effect<Success, Error, Requirements>;
```

例如，兑换凭据的操作可以在概念上理解为：

```ts
Effect<TokenResult, PairingUnavailable | DatabaseUnavailable, never>;
```

这个接口已经告诉调用者：

- 成功可以得到什么。
- 有哪些预期失败。
- 还需要提供什么依赖。

错误也成为了模块公共接口的一部分。

### 3. 在协议边界决定用户看到什么

打开 [http/database.ts](/home/v1hz/Projects/Rabi/apps/server/src/http/database.ts#L5)。

`databaseResponse` 专门负责将 `DatabaseUnavailable` 转换为 HTTP 503。

因此 Handler 可以直接写：

```ts
pairing.exchange(deviceCode).pipe(databaseResponse);
```

完整的传播过程如下。

```mermaid
flowchart TD
    A[数据库操作失败] --> B[databaseFailure]
    B --> C{Effect SQL 判断可重试?}
    C -->|是| D[DatabaseUnavailable]
    C -->|否| E[Defect]
    D --> F{当前协议边界}
    F -->|HTTP| G[503 Service Unavailable]
    F -->|WebSocket 已升级| H[1013 稍后重试]
    E --> I[未预期异常处理]
```

这里有一个非常实际的收益。

打开 [executorConnection.ts](/home/v1hz/Projects/Rabi/apps/server/src/handlers/executorConnection.ts#L83)。

假如 Executor 已经连接到 Server，此时数据库发生暂时性故障。

现在 Server 会告诉 Executor 稍后重试，Executor 可以保留凭据并尝试重连。

如果将数据库故障错误地解释为凭据失效，用户就可能被迫重新登录。

**同样一个底层错误，如何恢复取决于它所在的业务场景。**

因此我们统一错误分类，同时允许不同边界采用不同的恢复策略。

---

## 四、Effect 如何简化轮询

现在切换到 Executor。

打开 [login.ts](/home/v1hz/Projects/Rabi/apps/executor/src/cli/login.ts#L11)。

重点阅读 `awaitApproval`。

用户在浏览器确认之前，CLI 需要持续请求 Server，检查设备是否已经获得授权。

传统写法往往需要自己管理：

```ts
while (true) {
  const result = await request();

  if (result.status === "ok") {
    return result;
  }

  await sleep(5000);
}
```

实际项目还要考虑超时、取消、网络异常、定时器清理等问题。

现在我们使用 Effect 来表达这个行为。

### 1. 描述什么时候继续执行

核心代码如下。

```ts
Effect.repeat({
  schedule: Schedule.spaced(Duration.seconds(pairing.pollIntervalSeconds)),
  while: (token) => token.status === "pending",
});
```

这几行代码表达了三个信息：

| 代码              | 含义                          |
| ----------------- | ----------------------------- |
| `Effect.repeat`   | 操作成功后，根据条件继续执行  |
| `Schedule.spaced` | 每次执行结束后等待指定时间    |
| `while`           | 只有处于 pending 状态时才继续 |

轮询间隔由 Server 返回，目前为 5 秒。

我们只需要描述轮询规则，循环执行、等待和中断由 Effect 管理。

### 2. 将可以恢复的异常纳入轮询

同一个函数中还有这段代码。

```ts
Effect.catchReason(
  "HttpClientError",
  "TransportError",
  () => Effect.succeed({ status: "pending" } as const),
),

Effect.catchTag(
  "TimeoutError",
  () => Effect.succeed({ status: "pending" } as const),
),
```

假设用户正在浏览器中授权，恰好网络短暂中断。

此时直接退出登录流程，用户体验会很差。

因此在这个特定的轮询场景中，我们允许传输失败和单次请求超时继续等待。

```mermaid
flowchart TD
    A[请求设备凭据] --> B{请求结果}
    B -->|pending| C[等待轮询间隔]
    B -->|网络传输失败| C
    B -->|单次请求超时| C
    C --> A
    B -->|ok| D[结束轮询并保存凭据]
    B -->|配对失效| E[提示重新登录]
    B -->|其他错误| F[交给上层处理]
```

注意这里的 `pending` 是轮询内部用于决定是否继续的结果。网络失败时，客户端并不知道服务端真实的授权状态。

这个恢复策略只适用于当前场景。

### 3. 在外层限制整个操作的生命周期

打开 [login.ts 第 70 行](/home/v1hz/Projects/Rabi/apps/executor/src/cli/login.ts#L70)。

```ts
Effect.timeoutOrElse({
  duration: Duration.seconds(pairing.expiresInSeconds),
  orElse: () => Effect.fail(toCliError("配对已失效，请运行 rabi login 重试")()),
});
```

另外，在 [api.ts](/home/v1hz/Projects/Rabi/apps/executor/src/api.ts#L13) 中还有统一的单次请求超时。

```ts
const requestTimeout = Effect.timeout("10 seconds");
```

现在有三个相互独立的时间约束。

| 时间约束                 | 当前值 | 负责位置   |
| ------------------------ | -----: | ---------- |
| 单次请求最多等待多久     |  10 秒 | API Client |
| 两次轮询之间等待多久     |   5 秒 | Schedule   |
| 整个授权等待最多持续多久 | 600 秒 | 登录流程   |

这就是 Effect 组合能力的价值。

每个操作只关心自己的时间约束，然后通过组合形成完整行为。我们不需要维护一个包含多个时间戳、计时器和退出标记的循环。

---

## 五、Effect 如何简化断线重连

打开 [daemon/index.ts](/home/v1hz/Projects/Rabi/apps/executor/src/daemon/index.ts#L70)。

整个重连操作现在可以用一行代码表达。

```ts
yield * connect(connectionUrl, credential.value.accessToken).pipe(Effect.retry(reconnectPolicy));
```

这行代码非常值得记住。

它将两个原本容易混合在一起的问题分开了。

- `connect` 负责完成一次连接及其生命周期。
- `reconnectPolicy` 负责决定连接失败之后怎么办。

### 1. 一次连接只负责一次连接

打开 [connect](/home/v1hz/Projects/Rabi/apps/executor/src/daemon/index.ts#L15)。

它内部使用了 `Effect.callback`，将 WebSocket 的事件回调转换成 Effect 操作。

这个模块知道：

- 如何建立 WebSocket。
- 如何判断连接是否成功。
- 如何识别连接关闭原因。
- 如何释放连接资源。

但它不需要负责计算下一次重试时间。

这是很重要的职责分离。

### 2. 将重连规则独立成策略

打开 [reconnect.ts](/home/v1hz/Projects/Rabi/apps/executor/src/daemon/reconnect.ts#L8)。

核心规则可以概括为：

```ts
if (error._tag === "InvalidDeviceCredential") {
  return Cause.done(0);
}

const delay = error.connected ? 1 : seconds;

seconds = Math.min(delay * 2, 30);
```

它描述了三个业务决策。

| 场景                   | 策略                     |
| ---------------------- | ------------------------ |
| 设备凭据失效           | 停止重连，提示重新登录   |
| 连续连接失败           | 指数退避，最长等待 30 秒 |
| 曾经连接成功，随后断开 | 重置退避，从 1 秒开始    |

实际效果如下。

```text
首次连接失败    等待 1 秒
再次连接失败    等待 2 秒
再次连接失败    等待 4 秒
再次连接失败    等待 8 秒
再次连接失败    等待 16 秒
再次连接失败    等待 30 秒
再次连接失败    等待 30 秒

连接成功        正常运行

连接断开        等待 1 秒
再次连接失败    等待 2 秒

凭据失效        停止重连
```

这里使用的是 `Schedule.fromStep`。

Effect 提供调度器的执行机制，我们只需要补充项目特有的规则，例如连接成功后重置退避，以及凭据失效时终止重试。

当前仍然保留了少量状态计算，因为这些规则属于项目自己的连接策略。

### 3. 为什么轮询用 repeat，重连用 retry？

这是本次重构中非常值得掌握的一个区别。

|          | `Effect.repeat`            | `Effect.retry`       |
| -------- | -------------------------- | -------------------- |
| 触发条件 | 上一次执行成功             | 上一次执行失败       |
| 判断依据 | 成功返回值                 | 错误值               |
| 当前应用 | 配对轮询                   | WebSocket 重连       |
| 典型含义 | 请求成功了，但业务还没完成 | 操作失败了，希望恢复 |

设备配对返回 `pending`，说明这一次 HTTP 请求已经成功，只是用户尚未授权。

因此使用 `repeat`。

WebSocket 连接中断，说明本次连接操作失败，需要尝试恢复。

因此使用 `retry`。

**正确地建模成功与失败，往往会直接决定应该使用哪个框架能力。**

---

## 六、从整体上看，我们把复杂度转移到了哪里

回到你最初提出的理念，复杂度不会凭空消失，因此应该尽可能将非业务复杂度交给框架。

这次重构正是按照这个方向推进的。

| 复杂度           | 交给谁管理            | 项目仍需决定什么        |
| ---------------- | --------------------- | ----------------------- |
| 依赖获取与组合   | Effect Service、Layer | 模块职责与依赖关系      |
| 错误传播         | Effect 类型化错误通道 | 哪些错误可以恢复        |
| 数据库错误识别   | Effect SQL            | 如何映射为项目错误      |
| 事务管理         | Drizzle、PostgreSQL   | 哪些操作必须保持原子性  |
| 请求超时         | Effect.timeout        | 超时时间                |
| 轮询执行         | Effect.repeat         | 什么状态需要继续        |
| 重试执行         | Effect.retry          | 什么错误值得重试        |
| 时间调度         | Schedule              | 间隔与退避规则          |
| 并发任务生命周期 | Effect Fiber          | 哪些任务应该并行        |
| 回调异步操作     | Effect.callback       | 如何解释 WebSocket 事件 |

你会发现，我们始终保留了业务决策权。

是否允许重复兑换凭据、什么时候停止重连、数据库异常是否应该导致设备退出，这些问题仍然需要我们自己设计。

而计时器怎样工作、失败如何向上传播、循环如何中断，就可以尽量使用框架已有的能力。

---

## 七、以后写代码时，如何判断设计是否合理

这次已经将相关原则更新到了：

- [通用代码规范](/home/v1hz/Projects/Rabi/docs/standards/code.md)
- [Effect 错误处理规范](/home/v1hz/Projects/Rabi/docs/standards/effect-errors.md)

实际开发时，我建议你始终在脑子里保留下面五个问题。

| 写代码时问自己                             | 希望达到的结果               |
| ------------------------------------------ | ---------------------------- |
| 调用者需要知道多少内部细节？               | 接口简单，隐藏复杂度         |
| 同一个业务规则出现了几次？                 | 业务知识有唯一的维护位置     |
| 这段代码是在表达业务，还是在管理执行机制？ | 通用机制优先交给框架         |
| 当前这一层真的知道如何恢复错误吗？         | 在具备恢复能力的位置处理错误 |
| 将来规则改变，需要修改多少个模块？         | 变化尽可能局限在一个模块内部 |

尤其是第三个问题。

以后你准备自己写循环、计时器、重试、资源清理、异步任务管理时，都可以先停一下，看看 Effect 有没有现成的抽象。

---

## 值得记录的知识点

这次建议重点记住四个概念。

1. **Deep Module（深模块）**：通过简单接口隐藏复杂实现，降低调用者的认知负担。
2. **Information Hiding（信息隐藏）**：让容易变化的业务知识拥有明确的归属。
3. **Typed Error（类型化错误）**：将预期失败纳入公共接口，让编译器帮助检查错误处理。
4. **Policy 与 Mechanism（策略与机制）**：应用定义什么时候重试，框架负责如何执行重试。这是理解 Effect 的一个重要视角。

## 实现复盘

我认为这次重构最大的收益，是形成了三个相对清晰的层次。

```mermaid
flowchart TB
    A["应用边界<br/>HTTP Handler · CLI · WebSocket"]
    B["业务模块<br/>DevicePairing · DeviceManagement · DeviceAuth"]
    C["通用执行机制<br/>Effect · Schedule · Layer · Drizzle"]

    A -->|调用业务能力| B
    B -->|使用框架能力| C
```

目前仍有进一步优化的空间。例如 WebSocket 的事件适配还需要手动处理部分回调，重连策略也保留了少量自定义状态。后续可以结合双向消息、心跳和任务执行的实际需求，再评估 Effect Socket 等抽象的收益。

现阶段我建议保持这些边界，避免提前增加抽象。

**一个健康的项目允许内部实现逐渐变复杂，同时让使用这些实现的人依然觉得简单。**

这就是我希望 Rabi 在后续发展中始终保持的设计方向。
