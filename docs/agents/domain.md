# 领域文档

Rabi 使用单一领域上下文。讨论设计或编写 Spec 与 ticket 时，从[架构设计](../ARCHITECTURE.md)和相关包的 `AGENTS.md` 读取现有约束，沿用项目术语。有根目录 `GLOSSARY.md` 或相关 `docs/adr/` 条目时，一并阅读。

通过 `$grill-with-docs` 确认术语后，按需在根 `GLOSSARY.md` 记录定义。跨模块约定记入架构设计，包内约束记入该包的 `AGENTS.md`。对难以逆转且需要解释取舍的决定，在 `docs/adr/` 按需记录理由并从相关设计文档链接过去。
