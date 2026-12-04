# Issue tracker

Issue 和规格文档保存在 `.scratch/`。发布时按下列路径创建文件，读取时使用给定的路径，或在当前功能目录内按编号查找。

- 每个功能使用 `.scratch/<feature-slug>/`，规格文档保存在其中的 `spec.md`。
- 每条实施 Issue 使用 `issues/<NN>-<slug>.md`，从 `01` 起编号。依赖写在 `Blocked by:` 字段。
- 分诊状态写在文件开头附近的 `Status:` 字段，取值见 [Triage labels](triage-labels.md)。类别通过 `Category:` 记录，取 `bug` 或 `enhancement`。
- 评论按时间顺序追加到文件末尾的 `## Comments` 下。
- 拆分实施 Issue 时，写清交付目标、依赖和可验证的验收条件。新建的实施 Issue 默认使用 `Status: ready-for-human`。研究、分析和审查成果需要单独跟踪时，可建立辅助 Issue。

## Wayfinder

- 决策地图保存在 `.scratch/<effort>/map.md`，子票据保存在同目录下的 `issues/<NN>-<slug>.md`。
- 子票据的 `Type:` 取 `research`、`prototype`、`grilling` 或 `task`。`Blocked by:` 记录依赖票据的编号。
- 按编号选取依赖均已解决的开放票据。领取时写入 `Status: claimed`。解决时在 `## Answer` 下记录答案，写入 `Status: resolved`，并在地图的 `## Decisions so far` 中添加一行结论和票据链接。
- Wayfinder 的研究票据由当前 Agent 完成。需要编写项目代码的原型和验证交由维护者实施。
