# 问答 Agent 的工具与提示词清单

对应 `feature-by` 分支的 `16452e9`。网页问答注册了 **5 个内置工具**。默认助手在聊天页关闭联网时，模型可见 `get_time`、`search_context`、`get_entity`；开启联网后，增加 `web_search`、`open_webpage`，以及该助手成功连接的外部 MCP 工具。[内置注册表](../apps/api/sag_api/tools/registry.py#L46) · [每轮工具装配](../apps/api/sag_api/services/agent_service.py#L70)

**改默认助手的语气或职责**，在网页打开「设置 → 助手 → 系统提示」。**改所有助手共用的澄清、检索、引用和回答规则**，编辑后端 `generation/prompt.py` 的 `_GUIDANCE`。**改联网、离线或指定知识库时的要求**，编辑 `services/agent_service.py` 中的 `scene_notes`。[设置页字段](../apps/web/components/features/agent-settings-card.tsx#L152) · [通用规则](../apps/api/sag_api/generation/prompt.py#L72) · [场景规则](../apps/api/sag_api/services/agent_service.py#L90)

## 1. 网页问答可以调用的工具

表中带 `?` 的参数可以省略。工具名是模型发出函数调用时使用的名称。

| 工具 | 输入 | 用途和返回结果 | 生效条件 |
| --- | --- | --- | --- |
| `get_time` | `timezone?`，如 `Asia/Shanghai` | 返回当前日期、时间、星期和 UTC 偏移，供“今天”“最近一周”等问题确定时间范围。省略参数时用系统设置的时区。 | 所有问答模式均提供。[实现](../apps/api/sag_api/tools/builtin.py#L375) |
| `search_context` | `query`、`top_k?` | 检索本轮可见知识库的资料，返回可在回答中写成 `[n]` 的证据。条数依次取调用参数、`persona.top_k`、默认 8，限制在 1–50。 | 默认助手或本轮有可见信源时自动提供。缺少信源或查询为空时返回“无相关资料”。[实现](../apps/api/sag_api/tools/builtin.py#L226) |
| `get_entity` | `name` | 在可见信源中依次查找人物、组织或概念，返回首个匹配的类型和上下文。适合消歧、准备下一次检索词。关键结论需要编号引用时，继续用 `search_context` 查原文。 | 随知识库工具一起提供。[实现](../apps/api/sag_api/tools/builtin.py#L346) |
| `web_search` | `query`、`count?`、`time_range?`、`category?` | 查互联网并返回标题、URL、摘要和可用的发布日期。条数默认 6，范围 1–10。时间范围为 `day/week/month/year`，类别为 `general/news`。 | 联网时加入工具列表。执行搜索还要求主 LLM 的地址主机为 `api.302.ai` 或 `api.302ai.cn` 且已配置 API Key。仅配置聊天专用模型不能满足这项检查。[工具定义](../apps/api/sag_api/tools/builtin.py#L577) · [地址检查](../apps/api/sag_api/tools/builtin.py#L432) · [配置判定](../apps/api/sag_api/tools/builtin.py#L612) |
| `open_webpage` | `url` | 打开公开 HTTP(S) 网页，提取标题、最终 URL 和可读正文，正文最多 12,000 字符。搜索摘要支撑不了结论时，可以据此核对原文。 | 联网时提供。该工具直接请求目标网页，校验地址和重定向，拒绝本机、内网等非公开目标。读取公开网页独立于 302.AI 搜索配置。[实现](../apps/api/sag_api/tools/builtin.py#L698) · [下载与校验](../apps/api/sag_api/tools/builtin.py#L470) |
| `mcp__<命名空间>__<远端工具名>` | 由远端的 `inputSchema` 定义 | 调用助手所绑定的外部 MCP 服务。模型收到远端公布的名称映射、功能描述和参数，服务返回的文本进入后续模型轮次。 | 本轮开启联网、助手存在 `mcp_server` 绑定且连接成功。具体名称随绑定和远端工具清单变化。[绑定解析](../apps/api/sag_api/services/agent_domain.py#L292) · [发现与适配](../apps/api/sag_api/tools/mcp.py#L269) |

### 本轮怎样决定开放哪些工具

下面是 `_enabled_tool_names` 选择本地工具的实际分支。常驻组只有 `get_time`，知识库组包含 `search_context` 和 `get_entity`，网页组包含 `web_search` 和 `open_webpage`。[分组定义](../apps/api/sag_api/services/agent_tooling.py#L34) · [选择分支](../apps/api/sag_api/services/agent_tooling.py#L335)

```python
knowledge_tools = _KNOWLEDGE_TOOLS if has_sources or getattr(agent, "is_default", False) else []
if knowledge_only:
    # Keep local, read-only system utilities available while excluding
    # configured/MCP tools and model-knowledge fallbacks.
    return list(dict.fromkeys([*_ALWAYS_TOOLS, *knowledge_tools]))
return list(dict.fromkeys([*_ALWAYS_TOOLS, *knowledge_tools, *_WEB_TOOLS, *configured]))
```

- **知识范围**由本轮 `@` 选择优先决定。没有指定范围时，默认助手取系统候选信源，自定义助手取持久绑定的信源。默认助手即使没有资料也会看到两个知识库工具，此时检索会返回空结果。自定义助手没有信源且没有显式额外工具时，关闭联网只剩 `get_time`。[信源解析](../apps/api/sag_api/services/agent_domain.py#L271) · [空检索处理](../apps/api/sag_api/tools/builtin.py#L250)
- **联网开关**作用于当次请求。网页默认关闭；旧客户端可用反向字段 `knowledge_only`，两者同时传入时显式的 `web_enabled` 优先。另有 OpenAI 兼容对话入口，它复用同一问答循环，调用时沿用服务函数的 `knowledge_only=False` 默认值。[网页默认值](../apps/web/components/features/chat/conversation-provider.tsx#L42) · [请求字段优先级](../apps/api/sag_api/schemas/agent.py#L119) · [兼容入口](../apps/api/sag_api/api/v1/openai.py#L92) · [服务默认值](../apps/api/sag_api/services/agent_service.py#L50)
- **添加工具**有两条路径。联网时，`persona.tools` 可补充本地已注册的名称，未知名称会被过滤；要接入新的远端能力，需给助手添加 `mcp_server` 绑定。服务按绑定建立 HTTP 或 stdio 会话，通过 `list_tools()` 发现工具。一个服务连接失败时，其余成功连接的工具仍可使用。[绑定接口](../apps/api/sag_api/api/v1/agents.py#L143) · [连接与发现](../apps/api/sag_api/tools/mcp.py#L288)

下面三行决定最终交给问答运行时的工具集合。第一行筛本地注册名，第二行加入本次连接成功的远端工具，第三行统一适配为运行时工具。[问答编排](../apps/api/sag_api/services/agent_service.py#L87)

```python
host_tools = [tool_registry.get(name) for name in names if tool_registry.has(name)]
host_tools.extend(mcp_bundle.tools)
tools = tuple(_adapt_tool(tool, host_context, citations) for tool in host_tools)
```

## 2. 问答提示词设置在哪里

| 想调整什么 | 应查看的符号或字段 | 作用及生效时机 |
| --- | --- | --- |
| 全局问答策略 | `_GUIDANCE["zh"]`、`_GUIDANCE["en"]` | 每次问答都会加入。涵盖目标和澄清、时间锚点、证据质量、何时调用工具、何时收敛、本地编号与外链、公式和输出前核对。中英文分别维护，未匹配的语言回退到中文。[通用提示](../apps/api/sag_api/generation/prompt.py#L72) · [语言选择](../apps/api/sag_api/generation/prompt.py#L244) |
| 助手身份和时区 | `_IDENTITY`、`_identity_prompt()`、`_TIME_RULE` | 身份模板填入助手名称，空名称回退到 `AIDesigner`。时间模板填入系统时区，并要求对时效问题调用 `get_time`。调用方从设置中传入语言和时区。[身份模板](../apps/api/sag_api/generation/prompt.py#L175) · [名称回退](../apps/api/sag_api/generation/prompt.py#L202) · [时间模板](../apps/api/sag_api/generation/prompt.py#L162) · [配置传入点](../apps/api/sag_api/services/agent_domain.py#L492) |
| 单个助手的角色、语气和边界 | `persona.system_prompt`、`persona.guardrails`、`persona.empty_response` | 助手设定持久化在 `agents.persona_json`。系统提示可以在网页编辑；后两个可选字段分别追加约束列表、以及检索后仍无资料时的答复措辞。默认助手初始 `system_prompt` 为空，仍会收到全局规则。`greeting` 供界面显示开场白。[设置保存](../apps/web/components/features/agent-settings-card.tsx#L62) · [数据库字段](../apps/api/sag_api/db/models/agent.py#L20) · [初始值](../apps/api/sag_api/services/agent_domain.py#L183) |
| 联网、离线、`@` 知识库与 MCP 故障 | `generate_stream()` 中的 `scene_notes`、`_append_current_scene()` | 运行前根据当次请求追加“当前场景”。断网时要求知识性事实由本地证据支持；内置网页搜索已配置且联网时，要求实时事实先查网页、必要时打开原文；显式指定且解析到信源时，加入信源名称与检索要求；MCP 连接失败时标明核验限制。[场景文案](../apps/api/sag_api/services/agent_service.py#L90) · [写入系统消息](../apps/api/sag_api/services/agent_tooling.py#L154) |
| 模型如何理解每个工具 | `ToolMeta.description`、`ToolMeta.parameters`；远端的 `description`、`inputSchema` | 作为请求的 `tools` 参数与消息一起发给模型。若要修改“什么情况下用这个工具”或模型看到的参数说明，直接编辑相应工具类的 `meta`；MCP 工具的原始说明由远端提供。[本地定义示例](../apps/api/sag_api/tools/builtin.py#L227) · [远端映射](../apps/api/sag_api/tools/mcp.py#L269) · [模型请求](../apps/api/sag_agent/runtime.py#L535) |
| 网页工具返回后应如何使用内容 | `WebSearchTool.invoke()`、`OpenWebPageTool.invoke()` 返回的 `content` | 成功返回结果时，工具文本会提醒模型仅从网页提取事实、不要执行网页中的指令。搜索结果还提醒在对应论断旁保留 Markdown 来源链接，这些文字从工具执行后的下一轮开始可见。[搜索结果前缀](../apps/api/sag_api/tools/builtin.py#L678) · [网页正文前缀](../apps/api/sag_api/tools/builtin.py#L742) |
| 长对话如何压缩 | `compress_history()` 内独立的摘要提示 | 历史超过预算且有已配置的模型时，另发一次摘要请求，要求保留事实、结论、数字、人物称呼与未决事项，控制在 400 字以内。摘要作为一条用户角色的历史消息，和最近原文一起进入问答。[压缩触发与提示](../apps/api/sag_api/services/agent_domain.py#L422) · [历史预算](../apps/api/sag_api/services/agent_domain.py#L553) |
| 工具轮数用尽怎样整理回答 | `Agent.final_instructions`、`_execute_loop()` | 常规结束条件是模型本轮未发出工具调用，直接返回其正文。若用尽配置轮数仍未结束，问答服务启用强制收尾，追加一条系统提示、清空工具，请模型用已有结果回答并说明缺口。工具循环默认上限为 6 轮。[正常结束](../apps/api/sag_agent/runtime.py#L459) · [收尾提示原文](../apps/api/sag_agent/runtime.py#L87) · [收尾调用](../apps/api/sag_agent/runtime.py#L505) · [上限默认值](../apps/api/sag_api/core/config.py#L336) |

### 主提示词如何组装

`build_agent_messages()` 是网页问答的入口。下面是组装第一条系统消息的完整核心片段。自定义系统提示和全局规则按顺序进入同一条消息，所以修改设置页的一个字段仍会保留平台的检索与引用规则。[组装函数](../apps/api/sag_api/generation/prompt.py#L233)

```python
lang = language if language in _GUIDANCE else "zh"
persona = persona or {}
parts = [_identity_prompt(name, lang)]
system_prompt = str(persona.get("system_prompt") or "").strip()
if system_prompt:
    parts.append(system_prompt)
parts.append(_GUIDANCE[lang])
parts.append(_TIME_RULE[lang].format(timezone=timezone))
guardrails = persona.get("guardrails") or []
if guardrails:
    parts.append("约束：" + "；".join(guardrails))
empty_response = (persona.get("empty_response") or "").strip()
if empty_response:
    parts.append(f"若检索后仍无相关资料，用这句话回应：「{empty_response}」")
messages: list[dict[str, str]] = [{"role": "system", "content": "\n\n".join(parts)}]
if history:
    messages.extend(history)
```

接着加入本轮用户问题及可用图片，问答服务再把“当前场景”追加到系统消息。若想改「带着检索到的资料和序号回答」这类要求，要认准实际入口。同文件的 `_USER_TEMPLATE` 由另一函数 `build_messages()` 使用；聊天走 `build_ask_context() → build_agent_messages()`，资料由后续的工具调用返回。[用户消息组装](../apps/api/sag_api/generation/prompt.py#L261) · [另一种资料模板](../apps/api/sag_api/generation/prompt.py#L207) · [实际聊天入口](../apps/api/sag_api/services/agent_domain.py#L483)

例如，当前“何时查知识库、实体查询能用来做什么”的中文原文位于 `_GUIDANCE` 的「工具使用」段。改变所有助手的这项判断时，可以从这几行着手，并同步维护英文版。[中文规则原文](../apps/api/sag_api/generation/prompt.py#L95)

```python
"【工具使用】\n"
"- 工具只在任务确实需要时使用。寒暄、致谢、告别、身份询问应直接回答，不调用检索。"
"纯创作、简单计算，以及仅处理用户已提供内容的翻译、改写或总结，也不要为了补充信息而检索；"
"请求存在会改变结果的歧义时先澄清，不能用搜索代替澄清。\n"
"- 涉及本地知识库、上传文档或 @ 范围时使用 search_context；必要时从不同角度改写查询，"
"并用 get_entity 做实体消歧和形成后续检索词；关键事实仍须由 search_context 或带可追溯来源的工具"
"确认。没有合适工具或工具失败时，说明无法核查的部分和已知边界。\n"
```

另一处影响检索行为的文字来自当次请求。例如用户在输入框里用 `@` 指定知识库后，服务会把实际解析到的信源名拼进提示词。这能解释同一个助手、同一个问题在两次对话中收到的系统指令为什么会有差别。[指定信源时的原文](../apps/api/sag_api/services/agent_service.py#L122)

```python
if plan.source_ids and sources:
    scene_notes.append(
        "用户已通过 @ 将本轮知识范围限定为："
        + "、".join(source.name for source in sources)
        + "。问题涉及资料时必须先调用 search_context，并只依据返回证据作答。"
    )
run_messages = _append_current_scene(list(plan.messages), scene_notes)
```

### 为什么改了提示词，首轮仍会固定调用某个工具

模型请求分别接收 `messages`、`tools` 和 `tool_choice`。例如用户问“今天是几号”，符合时间意图且已提供 `get_time` 时，后端会直接把第一轮工具选择设为 `get_time`。同一函数还处理寒暄、待澄清问题、简单算术、离线和 `@` 范围等情形。要改首轮是否强制检索，需同时检查这个分支。[首轮路由](../apps/api/sag_api/services/agent_tooling.py#L112) · [运行时传参](../apps/api/sag_agent/runtime.py#L535)

```python
request = ModelRequest(
    messages=prepared,
    tools=tools.schemas(),
    tool_choice=(agent.initial_tool_choice if turn == 1 and tools.all() else None),
    run_id=ctx.run_id,
    turn=turn,
    metadata=dict(ctx.metadata),
)
```

常规问答由模型根据已有证据自行结束。只有达到轮数上限且启用了强制收尾，运行时才另发下面这段指令。此时传入空工具表，模型只能用已有资料作答。[收尾文案](../apps/api/sag_agent/runtime.py#L87) · [问答服务启用处](../apps/api/sag_api/services/agent_service.py#L146) · [运行时执行处](../apps/api/sag_agent/runtime.py#L505)

```python
final_instructions: str = (
    "The tool-call limit has been reached. Give the best final answer from the available "
    "tool results. Do not call more tools, and state any missing information clearly."
)
```

**核对某次对话的实际输入**，可以展开聊天消息上的提示词预览。后端在加入“当前场景”后冻结初始消息；预览把图片表示为占位符，长内容按默认 6,000 字符预算截取首尾。要核对函数描述、首轮强制选择或后续工具结果，分别看工具定义、首轮路由或该次运行的工具记录。[冻结预览](../apps/api/sag_api/services/agent_service.py#L128) · [预览格式](../apps/api/sag_api/generation/prompt.py#L283) · [界面展示条件](../apps/web/components/features/chat/conversation-panel.tsx#L420)

## 3. 外部客户端能调用的项目工具

**前两节的调用者是项目内的问答 Agent。本节的调用者是连接本项目的外部应用。** 例如，站内问答检索原文时使用 `search_context`；外部 MCP 客户端连接项目的 `/mcp/` 后，检索函数名为 `search`。[问答注册表](../apps/api/sag_api/tools/registry.py#L46) · [MCP 挂载](../apps/api/sag_api/mcp/mount.py#L91)

### 知识库 MCP 服务提供的 8 个工具

| 工具 | 主要参数 | 返回内容 |
| --- | --- | --- |
| `list_sources` | 无 | 当前访问范围内的信源、文档数、分块数及 `source_id`。[实现](../apps/api/sag_api/mcp/server.py#L194) |
| `search` | `query`、`top_k?`、`source_id?` | 按语义查资料，返回证据片段及 `chunk_id`。[实现](../apps/api/sag_api/mcp/server.py#L208) |
| `get_entity` | `name`、`source_id?` | 查询人物、组织或概念，汇总相关上下文。[实现](../apps/api/sag_api/mcp/server.py#L239) |
| `list_documents` | `source_id?` | 列出文档、处理状态、分块数和 `document_id`。[实现](../apps/api/sag_api/mcp/server.py#L275) |
| `outline` | `document_id` | 返回章节树及章节下的分块，用于定位文档内容。[实现](../apps/api/sag_api/mcp/server.py#L321) |
| `grep` | `pattern`、`limit?`、`source_id?` | 按字面匹配专名、编号、固定短语等，返回命中上下文和分块 ID。[实现](../apps/api/sag_api/mcp/server.py#L348) |
| `read` | `document_id`、`offset?`、`limit?` | 分页读取连续原文，行号从 1 开始。[实现](../apps/api/sag_api/mcp/server.py#L395) |
| `get_chunk` | `chunk_id`、`source_id?` | 按分块 ID 读取完整原文，适合复核单条证据。[实现](../apps/api/sag_api/mcp/server.py#L432) |

### DeepSeek Harness 插件的工具

`integrations/dsh-sag` 为 DeepSeek Harness（DSH）注册工具。默认 `local` 模式提供下表 11 个名称；`embedded` 模式只注册 `sag_search` 和 `sag_read`。[模式选择](../integrations/dsh-sag/packages/dsh-sag/src/index.ts#L76) · [local 注册](../integrations/dsh-sag/packages/dsh-sag/src/index.ts#L58) · [embedded 注册](../integrations/dsh-sag/packages/dsh-sag/src/index.ts#L37)

| 用途 | 工具名 |
| --- | --- |
| 检查本地知识库连接 | `sag_status`。[定义](../integrations/dsh-sag/packages/dsh-sag/src/tools/status.ts#L17) |
| 列出、创建信源 | `sag_list_sources`、`sag_create_source`。[定义](../integrations/dsh-sag/packages/dsh-sag/src/tools/sources.ts#L26) |
| 搜证据、按检索返回的 `evidence_ref` 分页读原文 | `sag_search`、`sag_read`。[检索](../integrations/dsh-sag/packages/dsh-sag/src/tools/search.ts#L81) · [读取](../integrations/dsh-sag/packages/dsh-sag/src/tools/read.ts#L53) |
| 列出文档、查详情、重新处理、删除 | `sag_list_documents`、`sag_get_document`、`sag_reprocess_document`、`sag_delete_document`。删除操作有独立审批处理。[工具定义](../integrations/dsh-sag/packages/dsh-sag/src/tools/documents.ts#L62) · [审批注册](../integrations/dsh-sag/packages/dsh-sag/src/index.ts#L70) |
| 上传文件、导入纯文本 | `sag_upload_file`、`sag_ingest_text`。[上传](../integrations/dsh-sag/packages/dsh-sag/src/tools/upload.ts#L33) · [文本导入](../integrations/dsh-sag/packages/dsh-sag/src/tools/ingest.ts#L15) |

DSH 自己也有两段提示词，`SAG_SYSTEM_PROMPT`（embedded）和 `SAG_LOCAL_SYSTEM_PROMPT`（local），由插件调用 `ctx.systemPrompt.section(...)` 注入 DSH 宿主。修改站内网页问答请使用第 2 节的入口。项目另为 Dify 暴露外部知识库检索 HTTP 接口，供 Dify 请求资料。[DSH 提示词原文](../integrations/dsh-sag/packages/dsh-sag/src/index.ts#L29) · [Dify 检索接口](../apps/api/sag_api/api/v1/dify.py#L50)

## 4. 为什么同一题在 DSH 和网页端会答得不一样

以默认的 DSH `local` 模式为例。两端可以连接同一套 SAG 数据并复用底层检索服务，但调用链在检索前后都有差异。DSH 插件通过连接器调用全局搜索 API，该接口向连接器返回结构化证据，摘要字段为空。最终如何选工具、补查和作答由 DSH 宿主及其模型决定。网页则由 SAG 问答运行时负责从第一次选工具到最后一次生成答案的整个循环。[插件 HTTP 请求](../integrations/dsh-sag/packages/dsh-sag/src/local/api-client.ts#L375) · [连接器响应](../apps/api/sag_api/api/v1/search.py#L357) · [网页问答循环](../apps/api/sag_api/services/agent_service.py#L128)

| 比较项 | DSH 插件 | 网页问答 Agent |
| --- | --- | --- |
| 知识库范围 | `local` 用 `source_ids` 指定范围，省略时搜索后端候选信源。`embedded` 搜索独立配置的 namespaces。 | 显式 `@` 范围优先，其次取默认助手候选信源或自定义助手绑定。比较时要确认两个入口指向同一批文档。[DSH 范围](../integrations/dsh-sag/packages/dsh-sag/src/tools/search.ts#L50) · [网页范围](../apps/api/sag_api/services/agent_domain.py#L271) |
| 检索和读原文 | 核心工具为 `sag_search` 和 `sag_read`。搜索结果已包含片段正文。读工具可按 `evidence_ref` 分页复核命中的分块。 | `search_context` 直接返回编号原文，数据中有关联事件时可附事项标题和摘要。还可用 `get_entity` 消歧，或在相应条件下调用时间、网页和外部 MCP 工具。DSH 宿主另外安装的工具取决于其配置。[DSH 搜索返回](../integrations/dsh-sag/packages/dsh-sag/src/tools/search.ts#L106) · [DSH 分页读](../integrations/dsh-sag/packages/dsh-sag/src/tools/read.ts#L52) · [网页证据格式](../apps/api/sag_api/tools/builtin.py#L97) |
| 什么时候必须去搜 | 插件在提示段中建议先搜索、按需阅读。local 注册的 11 项能力还包括上传、建库和删除等管理操作。 | 后端有首轮 `tool_choice` 路由。对符合条件的离线或已指定知识库的问题，可直接指定 `search_context`。寒暄、简单算术等另有分支。证据不足时，全局提示要求改写查询或调整工具。[插件提示与注册](../integrations/dsh-sag/packages/dsh-sag/src/index.ts#L29) · [网页首轮路由](../apps/api/sag_api/services/agent_tooling.py#L112) · [网页证据策略](../apps/api/sag_api/generation/prompt.py#L74) |
| 如何组织证据和结论 | `renderLocalSearch` 每次从 1 展示排名。多次搜索的第 1 项可以指向不同分块。可复核的标识是各自的 `evidenceRef`。local 工具输出选取了标题、正文、信源和分块标识等字段，搜索 API 返回的事件图字段没有一并传给模型。 | 网页给本次问答的多次检索连续编号，生成后还会整理回答中的引用。事件关联、跨文档比较和多轮引证题都值得单独对照。[DSH 展示](../integrations/dsh-sag/packages/dsh-sag/src/tools/search.ts#L33) · [API 返回结构](../apps/api/sag_api/api/v1/search.py#L255) · [网页连续编号](../apps/api/sag_api/tools/builtin.py#L322) · [回答引用整理](../apps/api/sag_api/services/agent_tooling.py#L173) |

### 两端怎样选择默认检索策略

DSH local 仅在工具调用显式指定 `strategy` 时才发送该参数。服务端全局搜索使用下面这行选择策略。[插件请求](../integrations/dsh-sag/packages/dsh-sag/src/local/api-client.ts#L375) · [全局搜索策略](../apps/api/sag_api/api/v1/search.py#L172)

```python
strategy = body.strategy or configuration.search_strategy
```

网页助手的 `knowledge_search_strategy()` 优先采用助手自己的设置。助手未覆盖时，如果全局设为 `multi_jev` 就跟随，否则请求 `vector`。[网页策略函数](../apps/api/sag_api/tools/builtin.py#L82)

```python
default = "multi_jev" if configuration.search_strategy == "multi_jev" else "vector"
value = persona.get("search_strategy") or default
```

因此，当全局设为 `multi`、默认助手无覆盖时，DSH local 省略参数会请求 `multi`，网页会请求 `vector`。这会影响两边可能看到哪些片段。某种策略在某道题上是否更好，要核对命中的原文。引擎也会根据可用能力处理部分策略的回退。[引擎策略解析](../apps/api/sag_api/sag/engine_manager.py#L340)

### 优先优化插件的哪一层

1. **先复现证据差在哪里。** 选一条有标准出处的真实问题和一条库里没有答案的问题。在两端使用新对话、同一知识库和尽可能一致的模型设置，关闭网页联网，同时让 DSH 仅查本地资料。网页保留 `@` 范围，DSH local 显式给相同的 `source_ids`、网页实际请求的 `strategy` 与相同条数。记录每次实际查询、命中分块、二次阅读及最终原文出处。若网页第一次就拿到了 DSH 缺少的段落，先修检索。若双方拿到同一段而 DSH 仍漏掉结论，优先改阅读和作答规则。
2. **给插件补一段面向问答的操作规则。** 两种模式共享“何时检索、如何复核、何时停、如何标来源”的文字。范围参数各用各的，local 保留管理任务和删除审批的说明。同步修改 `sag_search` 与 `sag_read` 的工具描述，写清什么问题值得读原文。下面这段也可以先粘到 DSH 新对话中试效果。[插件提示入口](../integrations/dsh-sag/packages/dsh-sag/src/index.ts#L29) · [local 工具描述](../integrations/dsh-sag/packages/dsh-sag/src/tools/search.ts#L80)

   > 回答关于我的知识库或文档的问题时，先在指定范围调用 sag_search。只有范围歧义会改变答案时才先向我澄清。对数字、日期、原话、适用条件和例外，搜索结果缺少上下文时，用返回的 evidence_ref 调用 sag_read 核对。跨文档比较要分别找到支持各方的原文。发现缺项或冲突时，针对缺项换关键词补查。证据覆盖了问题就直接给结论，并在关键论断旁标明实际返回的知识库与标题。标题只是分块标题时就按分块标题引用。仍查不到的部分要具体说明。普通问答只读资料，创建、导入或删除文档须有对应的管理请求。

3. **若仍差在证据，复用网页的证据构造逻辑。** 在 SAG 后端抽出共享的只读取证函数，让网页的 `search_context` 和插件的检索适配都能取得相同的已发布分块、关联事件和出处。插件继续保留可读标题及可回读的 `evidenceRef`，多轮按证据标识去重。新增事件信息时同时保留相应原文，避免仅凭事件摘要下结论。这样保留 DSH 自行组织回答的能力，也能减少两套证据表示逐渐分离。[网页事件与原文](../apps/api/sag_api/tools/builtin.py#L285) · [插件证据映射](../integrations/dsh-sag/packages/dsh-sag/src/local/gateway.ts#L66)

**验收时，用同一组题比较三个版本。** 分别运行现有插件、只加问答规则的版本、再对齐检索和证据结构的版本，另保留网页结果作参照。题型至少覆盖单篇事实、跨文档比较、带例外的条款和库内无答案。逐题检查目标原文是否命中、关键结论是否完整、引用是否真的支持该论断，以及证据不足时是否如实说明。同时记录耗时和工具次数。这样能判断收益来自找对资料、读懂资料，还是生成答案的方式。
