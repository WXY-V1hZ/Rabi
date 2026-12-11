# Effect Schema 规范

## 选择 Schema

| 需求                                                 | 使用                                                                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 描述对象字段或由判别字段区分的分支                   | 默认用 `Schema.Struct` / `Schema.Union`。例如设备配对请求和按 `status` 区分的兑换响应。               |
| 区分底层类型相同、含义不同的值                       | 用 `Schema.brand("名称")` 修饰基础 Schema。例如分别定义 `DeviceId` 和 `UserId`。                      |
| 为普通对象提供独立类型名，并集中静态构造或编解码工具 | 用 `Schema.Opaque`。例如为设备凭据集中提供 JSON 编解码工具。包住 `Struct` 时，解码结果仍是普通对象。  |
| 需要运行时实例、实例行为或 Schema 错误               | 用 `Schema.Class` / `Schema.TaggedClass`。需要 Schema 校验且按标签处理的错误用 `Schema.TaggedError`。 |

## 使用 brand

- 普通 Schema 在防止语义不同的值被混用时加 brand。只有格式或范围要求时，用 `.check(...)`。判别字段足以区分分支时，保留结构类型。
- `Schema.Opaque`、`Schema.Class`、`Schema.TaggedClass`、`Schema.Error` 和 `Schema.TaggedError` 显式填写第二个类型参数。默认用 `{ readonly brand: unique symbol }`，有意接受同形值时写 `{}`。
- 同一层值选用一种品牌机制。对象类型和它的字段各自表达语义，例如设备凭据带类 brand，设备 ID 和 access token 各自沿用字段 brand。
- 从同一个 Schema 派生解码侧的 `Type` 和编码侧的 `Encoded`。用 `.check(...)` 表达运行时校验，用 `Schema.brand(...)` 表达编译期区分，用 `Schema.RedactedFromValue(...)` 包装需要脱敏的值。
