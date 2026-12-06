## 协作规则

1. 项目代码由用户手写，Agent 负责辅助编码、维护文档。除非用户主动要求，Agent 不得修改代码。
2. Agent 提供代码建议时，应先联网搜索现有案例或查阅 [Effect源码](vendor/)，以提供优雅且符合最佳实践的代码。
3. 提交说明使用中文，技术标识符保留原文。标题格式为 `<type>(<scope>): <中文说明>`，scope 可省略；type 使用 `feat`、`fix`、`refactor`、`docs`、`test`、`build`、`ci` 或 `chore`。必要时在正文说明原因、行为变化和验证结果。

## 领域文档

本仓库采用单一领域上下文。探索代码或拟定设计、Issue 和测试前，阅读根目录的 [术语表](GLOSSARY.md) 以及与当前工作相关的 [ADR](docs/adr/)。按术语表中的定义使用领域术语。

发现术语缺口时，交由 `domain-modeling` 在术语达成一致后记录。提案与现有 ADR 冲突时，引用对应 ADR，并说明重新讨论该决定的理由。

## 文档结构与规范

- [项目架构与仓库布局](docs/architecture.md)
- [产品设计](PRD.md)
- [Executor 设计](docs/executor.md)

文档不应包含代码实现细节，应该是结构不敏感的。

## Agent 约束

- 禁止使用 subagent
