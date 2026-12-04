# 后端负责任务接续，Harness 推进一次运行

Rabi 的任务需要在云端进程重启或执行设备重新上线后接续。后端负责持久化任务和执行记录、判断等待条件并启动下一次运行，Agent Harness 负责推进一次 Agent Loop 运行。这个划分让任务接续遵循 Rabi 的设备与任务规则，同时由 Rabi 负责定义和验证可恢复的运行位置。循环实现见 [Agent Loop 实现决策](0003-use-pi-ai-for-model-calls.md)。
