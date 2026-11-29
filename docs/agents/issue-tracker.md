# 任务跟踪器

Rabi 使用仓库内的 [Journey](../../.agents/journey/AGENTS.md) 作为任务跟踪器。

- 技能要求发布 Spec 时，更新大任务文档 `specs/<slug>.md`。发布 tickets 时，每张票写一份 `YYYYMMDD/NNN-<slug>.md`，并链接到所属大任务。路径均相对 Journey 目录。
- 技能要求读取任务时，优先用给定的路径或全局编号查找。从大任务文档查看所属 tickets，从 Journey 的「当前安排」确认当前大任务及 `CURRENT`、`NEXT`。待选和暂缓事项见 [Backlog](../../.agents/journey/BACKLOG.md)。
- 技能要求分诊时，在目标文档顶部以 `**分诊:**` 记录[标签](triage-labels.md)。实现进度和验收按 Journey 记录。
