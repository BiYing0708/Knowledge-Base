# AIM 问答 · DeepSeek Harness

插件版本 0.2.3，兼容 DSH 0.2.2-rc.5。在原生工具会话里输入 `/aim 问题` 后，正文流式显示，思考和工具调用进入 DSH 活动区。点击回答下的「引用 N」可以分组查看来源、展开长摘要和查看原文。检索到的文档图片可在正文内点击预览。遇到模型连接中断时由 DSH 按提供方策略重试。

```text
请在知识库中找出登记表的插图并注明出处。
/aim --status
/aim 现在几点？
/aim --source SOURCE_ID 请总结规程里的验收材料。
```

普通消息由 DSH 模型按需调用 `aim_knowledge_qa`，在当前轮次中使用 AIM 策略。`/aim` 可直接进入这一流程并指定助手或信源。

本机单用户 AIM 自动向同一系统用户的插件提供短期问答凭据。请使用 0.2.3 配套后端以支持已发布文档的内嵌插图，从桌面图标正常启动 DSH。远程或密码部署支持显式 AIM 用户令牌。

安装桌面插件用 `dsh plugin --profile desktop add <tgz绝对路径>`，Web 版使用 `--profile web`。升级步骤、运行条件、审批和故障排查见交付包中的 `dsh-aim-qa.md` 或项目 `docs/dsh-aim-qa.md`。

开发验证可运行 `node --test`、`npm pack` 和 `node scripts/check-host.mjs <tgz路径>`。宿主测试独立安装插件、运行可复现的模型并断言实时和持久化的原生会话事件。
