# 使用 pi-ai 调用模型，由 Rabi Harness 推进循环

设备离线时，Rabi 需要保存模型提出的工具请求，并在获得结果后继续模型调用。我们使用 `@earendil-works/pi-ai` 接入模型，由 Rabi Harness 管理工具请求、结果回填和循环停止位置。这个选择让 Rabi 控制模型调用与设备执行之间的等待和接续，也由 Rabi 承担维护工具循环及运行事件的工作。
