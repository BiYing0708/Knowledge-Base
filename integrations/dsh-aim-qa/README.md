# AIM 问答 · DeepSeek Harness

在 DeepSeek Harness 的聊天框中使用 `/aim`。当前 DSH 模型负责生成检索词、调用 AIM 工具并作答。AIM 助手的配置决定可用工具、检索范围和首轮策略。每轮完成后，AIM 根据本次实际返回的资料校正引用。

```text
/aim 你好
/aim --source SOURCE_ID 这份手册规定的验收材料有哪些？
/aim --web 过去三个月有哪些更新？请给来源。
```

## 安装与登录

兼容 DeepSeek Harness `0.2.2-rc.5`。首次使用需要启动带 `/api/v1/agents/{agent_id}/qa/plan` 的 AIM API，设置 `AIM_QA_BASE_URL` 和用户登录令牌 `AIM_QA_TOKEN`，再启动 DSH。使用 `dsh plugin --profile web add <插件压缩包的绝对路径>` 安装到 Web profile。安装后输入 `/aim --help`。

完整安装、登录、指定信源、MCP 审批、故障排查及卸载步骤见项目的 `docs/dsh-aim-qa.md`。离线交付包中附有同名文档。

## 从源码验证

在本目录运行：

```sh
node --test
npm pack
```
