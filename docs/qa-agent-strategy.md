# AIM Knowledge Base 问答 Agent 的决策与执行

本文对应 `feature-by` 分支提交 `16452e9`，以网页聊天框发送一条问题为主线。文中的默认值来自这版代码，实际运行还受助手人格（`persona`）、部署配置、用户本轮的 `@` 范围和联网开关影响。

**核心机制是一个带工具的模型循环。** 应用先确定模型能看到哪些资料、能用哪些工具，并给第一次模型请求设置工具选择策略。此后，模型每轮都读到此前的对话和工具结果，可以继续调用工具，也可以直接输出答案。通常，**当前模型轮结束且没有返回工具调用**，运行时就把该轮正文作为最终答案。默认六轮仍在调用工具时，应用会额外发起第七轮，移除全部工具，要求模型根据已有证据收尾。[问答编排](../apps/api/sag_api/services/agent_service.py#L40) · [运行时主循环](../apps/api/sag_agent/runtime.py#L452)

## 1. 从“发送”到“回答”的完整路径

```mermaid
flowchart TD
    A["用户发送问题、图片、@ 范围和联网开关"] --> B["保存用户消息，读取历史，构造提示词"]
    B --> C["解析可见信源，挂载本轮工具，计算首轮 tool_choice"]
    C --> D["发起一轮模型请求"]
    D --> E{"这一轮返回了工具调用？"}
    E -->|否| F["采用本轮正文，可直接回答或向用户澄清"]
    E -->|是| G["检查工具与参数，执行本批调用"]
    G --> H["把每项结果或错误写回上下文"]
    H --> I{"还有常规模型轮次？"}
    I -->|有| D
    I -->|无| J["移除工具，追加收尾指令，再调用模型一次"]
    J --> F
    F --> K["校正引用，保存助手消息，发送最终结果"]
    D -.->|模型异常或取消| L["进入失败或取消处理"]
```

1. **前端发起。** 聊天面板检查模型配置、输入和当前页面会话管理器中是否已有生成任务，先上传本轮图片，再发送问题。草稿在首次发送时建立会话。Web 客户端一次只允许一个活动生成任务；切换页面和会话时，流由共享的会话运行时管理。[聊天面板](../apps/web/components/features/chat/conversation-panel.tsx#L520) · [前端会话运行时](../apps/web/lib/conversation-runtime.ts) · [会话 Provider](../apps/web/components/features/chat/conversation-provider.tsx)
2. **后端准备。** `POST /api/v1/agents/{agent_id}/threads/{thread_id}/ask` 检查身份、Agent、会话归属和 LLM 配置。`AskRequest` 允许至多 4,000 字符、4 张图片、8 个显式信源 ID。文本和图片至少要有一项。随后先保存用户消息，再构造本轮输入。因此后续生成失败时，用户问题仍可保留在会话里。[请求结构](../apps/api/sag_api/schemas/agent.py#L100) · [问答路由](../apps/api/sag_api/api/v1/agents.py#L338) · [准备问答](../apps/api/sag_api/services/agent_domain.py#L510)
3. **组装本轮 Agent。** `generate_stream` 解析信源和 MCP 绑定，把工具名称、说明和参数结构交给模型，向系统消息追加联网状态、知识范围和工具可用性。初始输入中没有预先拼好的检索片段。知识库证据要等到 `search_context` 实际执行后才进入模型上下文。[问答编排](../apps/api/sag_api/services/agent_service.py#L40) · [Agent 提示词构造](../apps/api/sag_api/generation/prompt.py)
4. **运行、推送、保存。** `AgentRuntime` 生成运行事件，Web 接口通过 SSE（服务器发送事件）持续推送。前端先显示增量文本和工具活动，最后用 `run.completed` 中校正过的正文和引用更新消息。持久化由应用层负责。[运行时](../apps/api/sag_agent/runtime.py#L367) · [事件到界面状态的映射](../apps/web/lib/conversation-runtime.ts#L814)

**发送时固定本轮输入**　[conversation-panel.tsx L541–550](../apps/web/components/features/chat/conversation-panel.tsx#L541)

```tsx
const uploaded = pendingImages.length
  ? await Promise.all(pendingImages.map((item) => api.uploadAttachment(item.file)))
  : [];
runtime.activate(sessionId);
const request = runtime.send(sessionId, {
  query,
  attachmentIds: uploaded.map((item) => item.id),
  sourceScope: selectedScope,
  webEnabled,
});
```

`query` 是本轮文本。`attachmentIds` 来自刚完成的上传，`sourceScope` 是发送时选中的范围，`webEnabled` 是当时的联网开关。后端用这些值准备同一次运行，因此回看一次回答时，应核对发送时的选项。

## 2. 谁决定第一步调用什么工具

`_initial_tool_choice` 是一组**按顺序匹配**的规则。它先整理问题中的空白，再根据词形、联网模式、显式范围和已挂载工具生成首轮 `tool_choice`。它把选择约束发给模型提供方，工具的具体参数仍由模型生成。后续模型轮次保留可用工具，恢复提供方的默认选择行为。[首轮决策函数及正则](../apps/api/sag_api/services/agent_tooling.py#L45) · [模型请求构造](../apps/api/sag_agent/runtime.py#L522)

| 优先级 | 命中条件 | 首轮选择及示例 |
| --- | --- | --- |
| 1 | 工具列表为空 | 路由函数返回 `auto`，实际请求省略工具和 `tool_choice`。 |
| 2 | 完整匹配常见寒暄、致谢、告别或身份询问 | `none`。例如“你好”“你是谁？”，模型可直接用助手身份回答。 |
| 3 | 完整匹配需要先澄清的短句，或仅含数字、算符等的算术字符串 | `none`。例如“推荐一下”“最近怎么样”“(8+4)/3”。模型仍要自行决定澄清的措辞或算术答案。 |
| 4 | 空文本（可有图片），或命中翻译、润色、创作、总结所给内容等提示词 | `auto`。例如“翻译以下内容”。提示词鼓励直接处理，同时保留模型选工具的自由。 |
| 5 | 命中明确时间、相对时间或时效性规则，且有 `get_time` | 指定 `get_time`。例如“过去三个月有哪些更新？”；即使同时选了知识源，也先建立时间锚点。 |
| 6 | 关闭联网，或显式选择了信源，且有 `search_context` | 指定 `search_context`。例如在 `@项目手册` 范围内问“验收要提交哪些材料？”。 |
| 7 | 明确要求研究、检索、数据或来源等，且有名称或描述匹配的研究工具；或时间意图缺少时钟但有研究工具 | `required`，由模型选择一个可用工具。此值本身并未指定一定调用网页搜索。 |
| 8 | 其余情况 | `auto`，模型可直接回答、提出澄清或调用工具。 |

这里的顺序会影响实际体验。例如“最近怎么样”先命中澄清规则；“翻译这段关于本周发布会的文字”先命中文本处理规则。另一个细节是，第 6 条只检查开关、显式范围和可用工具，**没有另做事实性分类**。默认离线且挂载了知识工具时，未被前面规则识别的问题也可能被指定先搜一次。系统提示词中“仅在问题依赖资料时检索”表达的是模型应遵循的原则。[路由策略测试](../apps/api/tests/test_agentic.py#L156)

**首轮路由为什么有优先级**　[agent_tooling.py L127–151](../apps/api/sag_api/services/agent_tooling.py#L127)

```python
if not tools:
    return "auto"
names = {tool.spec.name for tool in tools}
normalized = " ".join(query.strip().split())
if _DIRECT_INTENT.fullmatch(normalized):
    return "none"
if _CLARIFICATION_FIRST_INTENT.fullmatch(normalized) or _SIMPLE_ARITHMETIC.fullmatch(normalized):
    return "none"
if not normalized or _DIRECT_RESPONSE_HINT.search(normalized):
    return "auto"

temporal = bool(
    _TIME_INTENT.search(normalized)
    or _RELATIVE_TIME_INTENT.search(normalized)
    or _TIME_SENSITIVE_INTENT.search(normalized)
)
if temporal and "get_time" in names:
    return _named_tool_choice("get_time")
if (knowledge_only or scoped) and "search_context" in names:
    return _named_tool_choice("search_context")
if _EXPLICIT_RESEARCH_INTENT.search(normalized) and any(_tool_supports_research(tool) for tool in tools):
    return "required"
if temporal and any(_tool_supports_research(tool) for tool in tools):
    return "required"
return "auto"
```

读这段函数可以沿着每个 `return` 往下走。以“最近怎么样”为例，它先在 `_CLARIFICATION_FIRST_INTENT` 命中后返回 `none`，后面的时间分支根本不会执行。换成“过去三个月有哪些更新？”，前面几个条件均未命中，`temporal` 和工具名单才共同决定返回命名的 `get_time`。

**同一个路由决定只作用于第一轮**　[runtime.py L535–543](../apps/api/sag_agent/runtime.py#L535)

```python
prepared = tuple(normalize_messages(model_messages))
request = ModelRequest(
    messages=prepared,
    tools=tools.schemas(),
    tool_choice=(agent.initial_tool_choice if turn == 1 and tools.all() else None),
    run_id=ctx.run_id,
    turn=turn,
    metadata=dict(ctx.metadata),
)
```

`messages` 装入当前全部上下文，`tools.schemas()` 给出这一轮可用的函数和参数。只有 `turn == 1` 且存在工具时才传入首轮选择。到了第 2 轮，`tool_choice` 变为 `None`，模型因而可以读完第一批结果就回答，也可以再选工具。

## 3. 工具从哪里来，能访问什么

**知识范围。** 非空的 `source_ids` 优先于助手绑定。服务端按用户选择顺序去重，排除不可用或正在删除的信源。显式选择全部失效时，检索范围为空。没有显式选择时，默认助手按片段数、事件数、更新时间降序并以 ID 打破平局，取最多 16 个候选；自定义助手通过自己的信源绑定选取候选。这个过程决定“允许搜哪里”，实际命中要看工具结果。聊天消息保存当时的信源 ID 和名称快照，历史标签与答案引用分别展示。[信源范围解析](../apps/api/sag_api/services/agent_domain.py#L271) · [候选排序与上限](../apps/api/sag_api/services/source_service.py#L57) · [范围快照](chat-source-scope.md)

**联网范围。** Web 聊天默认 `web_enabled=false`。显式传入该字段时优先采用它，旧客户端只传 `knowledge_only` 时取其反值。关联网会移除外部搜索及 MCP 工具，保留时钟和符合挂载条件的知识工具。这里的“关联网”指问答工具的范围，所配置的生成模型或嵌入模型仍可使用远程服务。[请求兼容逻辑](../apps/api/sag_api/schemas/agent.py#L100) · [工具挂载](../apps/api/sag_api/services/agent_tooling.py#L330) · [查询侧模型连接](chatbot-connections.md)

| 工具 | 可用条件 | 结果如何影响下一轮 |
| --- | --- | --- |
| `get_time` | 始终挂载。支持可选 IANA 时区，缺省取系统配置 | 返回本地日期、星期、UTC 偏移和 UTC 时刻。模型可把“上周”换成绝对日期，再决定搜本地或外部资料。 |
| `search_context` | 有可见信源，或当前助手是默认助手 | 返回带连续编号的原文证据，可带事项标题和摘要。模型可引用、改写查询再搜，或说明缺口。默认助手即使暂时没有可检索资料也可挂载该工具；无可见信源时返回“无相关资料”。 |
| `get_entity` | 与知识检索工具同样的基础挂载条件 | 按可见信源顺序查询实体，首个命中即返回其类型和相关上下文。适合消歧和形成后续检索词，结果自身不生成本地引用编号。 |
| `web_search` | 开联网时列入内置工具；要成功搜索还需受支持的 302.AI 地址和原始 LLM API Key | 提交查询，可指定日期窗口和网页或新闻类别，默认 6 条、最多 10 条。返回标题、URL、可用的发布日期和摘要；配置缺失时向模型报告不可用。 |
| `open_webpage` | 开联网时列入内置工具 | 打开公开 HTTP(S) 页面，提取正文和最终 URL。提示词要求在摘要不足以支撑关键结论时打开可信来源；工具会检查地址并限制读取量，正文最多保留 12,000 字符。 |
| `mcp__命名空间__工具名` | 开联网，且助手绑定的 MCP 服务能连接并列出工具 | 按绑定通过 Streamable HTTP 或 stdio 建立本轮会话，把远端描述和输入结构暴露给模型。结果文本可用于下一轮，可追溯 URL 可形成外部引用。单个服务连接失败会生成告警，其他工具仍可用。 |

开联网时还会合并人格配置中的 `tools`，其中的本地工具名须存在于注册表。远端 MCP 工具按本轮连接结果另行加入。宿主适配器目前统一将这些工具标为 `READ_ONLY`，使用默认的无需审批设置。这个标记描述本地调度行为；远端工具的实际副作用仍取决于它的实现。通用运行时另提供允许、拒绝和等待审批的能力。[内置注册表](../apps/api/sag_api/tools/registry.py) · [内置工具实现](../apps/api/sag_api/tools/builtin.py#L226) · [MCP 工具与会话](../apps/api/sag_api/tools/mcp.py#L245) · [宿主适配器](../apps/api/sag_api/services/agent_tooling.py#L343)

**显式选择的知识范围如何生效**　[agent_domain.py L281–289](../apps/api/sag_api/services/agent_domain.py#L281)

```python
if source_ids:
    return await search_source_candidates(session, source_ids)
if agent.is_default:
    return await search_source_candidates(session)
bindings = await list_bindings(session, agent)
src_ids = [b.target_id for b in bindings if b.target_type == BindingTargetType.SOURCE]
if not src_ids:
    return []
return await search_source_candidates(session, src_ids)
```

三个返回点决定范围的来源。用户传入非空 ID 后，第一个 `return` 已经结束函数；即便这些 ID 最终全被过滤，此次查询也不会再走默认助手的全库候选分支。对自定义助手，最后一次调用只带上 `SOURCE` 类型的绑定。

**宿主怎样组成可调用的工具表**　[agent_tooling.py L330–340](../apps/api/sag_api/services/agent_tooling.py#L330)

```python
def _enabled_tool_names(agent, *, has_sources: bool = False, knowledge_only: bool = False) -> list[str]:
    persona = agent.persona or {}
    names = persona.get("tools")
    configured = [name for name in names if isinstance(name, str)] if isinstance(names, list) else []
    # 检索是信源挂载带来的基础能力，不应依赖 persona 中是否碰巧保存了 tools 字段。
    knowledge_tools = _KNOWLEDGE_TOOLS if has_sources or getattr(agent, "is_default", False) else []
    if knowledge_only:
        # Keep local, read-only system utilities available while excluding
        # configured/MCP tools and model-knowledge fallbacks.
        return list(dict.fromkeys([*_ALWAYS_TOOLS, *knowledge_tools]))
    return list(dict.fromkeys([*_ALWAYS_TOOLS, *knowledge_tools, *_WEB_TOOLS, *configured]))
```

这里构造的是工具名清单。`knowledge_only=True` 会提前返回，剩余路径才会加入网页工具和人格配置中的工具。`dict.fromkeys` 在去重的同时保留顺序。MCP 另有一层开关，`generate_stream` 在关闭联网时将 `mcp_specs` 设为空列表，开启时才解析绑定。

## 4. Agent 如何“思考”，工具如何被执行

### 模型如何得到下一步所需的信息

系统消息依次组合助手身份、可选的人格提示、通用工作原则、时区规则，以及可选的约束和无资料时的回复。宿主再追加本轮场景，例如限定哪些知识源、联网是否开启、哪些 MCP 服务连接失败。模型得到的输入顺序是系统消息、历史消息、当前问题；本轮图片以多模态内容传入。[提示词与消息构造](../apps/api/sag_api/generation/prompt.py) · [动态场景](../apps/api/sag_api/services/agent_service.py#L90)

提示词让模型先明确目标、对象、范围、时限、约束和交付标准。缺失信息会实质改变结果时，先集中问 1–3 个问题；次要缺口可以声明假设并推进。复杂问题可拆步骤。每次拿到证据后，模型应判断其是否相关、够新、足以支持结论；材料含糊或冲突时，换查询角度、时间窗口或工具。重要且时效性强的事实，在条件允许时用两个独立来源核验。**这些是提示词要求；主循环没有单独的规划模型、证据充分性评分器或逐条事实审核步骤。** 最终是否继续查，体现在下一轮模型有没有发出工具调用。[中英文工作原则](../apps/api/sag_api/generation/prompt.py#L73) · [实际停止条件](../apps/api/sag_agent/runtime.py#L452)

**提示词如何引导模型先澄清或继续查证**　[prompt.py L74–81](../apps/api/sag_api/generation/prompt.py#L74)

```python
"【工作目标】\n"
"- 以解决用户问题并交付可直接使用的结果为首要目标。先在内部明确目标、对象、范围、时限、"
"约束和成功标准，再决定是直接回答、澄清还是调用工具；不要输出冗长的内部思维过程。\n"
"【澄清与推进】\n"
"- 若缺少的信息会实质改变结论或交付物，先集中提出 1–3 个简短、可回答的关键问题，"
"不要带着根本歧义盲目检索。次要信息可采用合理默认值，明确说明假设后继续推进，避免过度反问。\n"
"- 复杂任务先拆成必要步骤并持续推进；每次工具结果都用于更新判断。证据不足、过旧或冲突时，"
"应调整查询、时间范围或工具，而不是重复同一搜索。达到交付标准后及时收敛。\n"
```

这是实际系统提示中的中文片段。它把“缺少信息是否实质改变结论”交给模型判断。模型可以直接问一个澄清问题；若已有资料彼此矛盾，它也可以在下一轮用不同的查询词。运行时只能观察到最终发出的文本或工具调用。

### 一批工具调用的执行顺序

1. **接收模型输出。** 每个常规轮次用一次流式模型请求同时承载文本生成和工具选择。适配器即时转发正文增量，按调用索引拼接流式返回的工具名、调用 ID 和 JSON 参数，结束后把解析好的调用交给运行时。一个轮次可以包含多个调用。[模型流适配](../apps/api/sag_api/generation/llm.py#L177)
2. **预检并调度。** 运行时按声明顺序检查工具是否存在、JSON 是否可解析，并运行工具提供的可选验证器和审批钩子。通用 SDK 支持并行；当前问答的宿主适配器为工具显式设置 `SEQUENTIAL`，使同一批工具依次执行，也让多次知识检索的引用编号稳定。工具内部仍可并发检索多个来源。[批次调度与预检](../apps/api/sag_agent/runtime.py#L596) · [问答工具适配](../apps/api/sag_api/services/agent_tooling.py#L343)
3. **回填结果。** 助手消息保存所请求的 `tool_calls`。随后每项结果以 `role=tool` 和对应的 `tool_call_id` 追加到本次上下文。下一轮模型看到先前的提问、自己发出的调用和工具返回的文本。工具耗时、来源、检索计数等详细信息另行供界面和追踪使用。[运行循环](../apps/api/sag_agent/runtime.py#L452) · [工具记录和引用](../apps/api/sag_api/services/agent_service.py#L191)
4. **区分空结果与执行失败。** “无相关资料”是一次成功调用的空结果；未知工具、参数解析失败、超时和执行异常会生成 `tool.failed`，并把错误作为工具消息反馈给模型。通常下一轮仍可改查、换工具或说明限制。默认单工具超时为 30 秒。`multi_jev` 的知识检索会按信源批数、召回和精排预算放宽外层工具时限。[错误和超时处理](../apps/api/sag_agent/runtime.py#L635) · [JEV 工具预算](../apps/api/sag_api/services/agent_tooling.py#L343)

**批次调度以哪个变量决定串行**　[runtime.py L603–615](../apps/api/sag_agent/runtime.py#L603)

```python
prepared: list[tuple[ToolCall, AgentTool, Mapping[str, Any]] | _ToolOutcome] = []
for call in calls:
    value = await self._preflight_tool(handle, registry, call, turn)
    prepared.append(value)

executable = [value for value in prepared if isinstance(value, tuple)]
sequential = self.config.tool_execution == ToolExecutionMode.SEQUENTIAL or any(
    tool.spec.execution_mode == ToolExecutionMode.SEQUENTIAL for _, tool, _ in executable
)
executed: dict[str, _ToolOutcome] = {}
if sequential:
    for call, tool, arguments in executable:
        executed[call.id] = await self._execute_tool(handle, call, tool, arguments, turn)
```

`prepared` 同时容纳通过预检的调用和预检失败的结果，`executable` 只取其中可执行的元组。任一工具要求 `SEQUENTIAL`，整个批次便进入 `for` 循环；对当前问答助手，宿主给每个工具都设置了这个标志。每次 `await` 完成后才启动下一个工具，后一次检索便能从更新后的引用总数继续编号。

**本轮工具结果如何成为下一轮的输入**　[runtime.py L468–486](../apps/api/sag_agent/runtime.py#L468)

```python
outcomes = await self._execute_tool_batch(handle, tools, assistant.tool_calls, turn)
for outcome in outcomes:
    message = AgentMessage(
        role="tool",
        content=outcome.model_content,
        tool_call_id=outcome.call.id,
        name=outcome.call.name,
        metadata={
            "is_error": outcome.error is not None,
            "details": dict(outcome.result.details) if outcome.result else {},
        },
    )
    await self._emit(
        handle,
        EventType.MESSAGE_STARTED,
        turn=turn,
        payload={"role": "tool", "tool_call_id": outcome.call.id},
    )
    handle.context.messages.append(message)
```

例如模型先调用 `search_context`，结果文本放进 `content`，对应的调用 ID 放进 `tool_call_id`。最后的 `append(message)` 写入该运行的上下文；下一次构造 `ModelRequest` 就会带上它。工具失败时也会形成一条结果消息，`outcome.model_content` 提供错误描述，模型因此可以调整下一步。

**模型连接。** 问答可使用原始生成连接，也可启用单独配置的 Chatbot LLM 和查询嵌入连接。`QueryAgentRuntime` 为一次运行保持连接配置快照，避免同一问题的多轮调用在中途改用新设置。使用 Responses API 时，提供方支持的推理配置和同一运行内的推理状态回放由专门的适配器处理，与界面显示的“思考”步骤分开。[查询模型与运行时](../apps/api/sag_api/generation/chatbot.py#L58) · [Responses 接入与推理配置](responses-api.md)

## 5. 一次知识检索怎样变成可引用的证据

以 `search_context(query, top_k)` 为例，模型提供查询词，宿主控制信源范围、可见文档、排序以及引用编号。

1. **选策略和条数。** 优先取助手人格的 `search_strategy`；未指定时，显式启用的全局 `multi_jev` 会传给问答工具，其余通常沿用问答的 `vector` 默认值。因此，看到全局搜索配置为 `multi`，不能据此断定聊天也用 `multi`。`top_k` 依次取工具参数、人格值、默认 8，并限制在 1–50。[策略选择](../apps/api/sag_api/tools/builtin.py#L82) · [工具入口](../apps/api/sag_api/tools/builtin.py#L226)
2. **约束可检索版本。** 服务查询文档的当前发布指针，仅将符合发布条件的输入交给检索引擎。召回后再检查指针和删除状态，避免把刚下线或被替换的片段交给模型。这也解释了“已有知识源”和“这个问题能拿到证据”之间的差别。[发布范围](../apps/api/sag_api/services/retrieval_service.py#L48) · [返回前的再检查](../apps/api/sag_api/services/agent_tooling.py#L393)
3. **普通路径合并多种信号。** 应用并行运行引擎检索与词法召回，候选上限为 `min(50, max(3 × top_k, top_k + 8))`。随后合并重复片段，结合引擎分数、原排名、词法相关度和精确命中加分，过滤低相关内容。知识工具还并行尝试直接召回事项；可追溯的事项证据优先，必要时回取原文块，再用仅命中片段的结果补足。事项召回失败时仍可使用原文结果。[候选召回与合并](../apps/api/sag_api/services/retrieval_service.py#L314) · [重排](../apps/api/sag_api/services/retrieval_service.py#L174) · [事项与原文对齐](../apps/api/sag_api/tools/builtin.py#L125)
4. **JEV 路径保留引擎排序。** 显式使用 `multi_jev` 时，由引擎负责召回和精排。应用保留已选证据和事项的顺序，避免追加未参与精排的词法结果或独立事项。如果配置允许回退且实际返回粗排结果，工具会在交给模型的正文中标明。[JEV 与普通路径的分支](../apps/api/sag_api/services/retrieval_service.py#L314) · [知识工具的证据处理](../apps/api/sag_api/tools/builtin.py#L250)
5. **把证据交还模型。** 命中事项时返回“事项标题、摘要、原文证据”；只有片段时返回“标题、正文”。每条得到本次运行内连续编号，后续搜索从已有引用数继续编号。结构化引用记录应用信源 ID、片段 ID、标题、摘录和分数，每条最多附带 3 个按信源配置与片段匹配的事项。部分结果还生成 `universe.activation` 事件，让界面展示本轮涉及的事件、实体和关系。[证据格式化](../apps/api/sag_api/tools/builtin.py#L97) · [结构化引用](../apps/api/sag_api/generation/prompt.py#L318) · [知识图活动事件](../apps/api/sag_api/services/agent_tooling.py#L463)

**普通检索与 JEV 在哪里分流**　[builtin.py L256–276](../apps/api/sag_api/tools/builtin.py#L256)

```python
retrieval = retrieve_relevant_sections(
    ctx.engine_manager,
    ctx.sources,
    query,
    strategy=strategy,
    top_k=limit,
)
is_jev = strategy == "multi_jev"
if is_jev:
    outcome = await retrieval
    event_scores: dict[tuple[str, str], float] = {}
else:
    outcome, event_scores = await asyncio.gather(
        retrieval,
        recall_event_scores(
            ctx.engine_manager,
            query,
            sources_by_config,
            limit=limit,
        ),
    )
```

`retrieval` 先创建一个待执行的检索协程。JEV 分支直接等待其输出；普通分支用 `asyncio.gather` 同时等待片段检索和 `recall_event_scores`。这解释了为什么时间线只显示一次 `search_context`，内部却可能同时进行两类召回。

**证据如何取得跨轮次的引用编号**　[builtin.py L319–326](../apps/api/sag_api/tools/builtin.py#L319)

```python
if published != await published_document_inputs(ctx.sources):
    sections = []
    graph = None
offset = max(0, ctx.citation_offset)
citations = build_citations(sections, source_refs, list(graph.events) if graph is not None else None)
for c in citations:
    c["n"] = c["n"] + offset
content = _format_sections(sections, offset, list(graph.events) if graph is not None else None)
```

工具返回前再次检查发布范围。若文档版本在检索期间变化，它清空这批片段及图结果。若结果仍有效，假设上次已产生两个引用，本次局部编号 1 会加上 `offset=2` 成为 `[3]`；格式化给模型的证据与返回给前端的引用沿用同一个偏移量。

**多源调用的耗时。** 一次工具调用内部，纯向量路径优先尝试批量块向量召回；走逐源搜索路径时，默认最多并发 4 个信源，单源召回超时基准为 12 秒。普通逐源分支允许保留其他成功来源的结果，JEV 分支遇到未处理的单源异常则取消同批其余任务并上报。排查慢回答时，可以先看工具步骤里的召回与重排耗时，再看模型轮次耗时。[多源检索](../apps/api/sag_api/sag/search_reader.py#L239) · [检索统计](../apps/api/sag_api/services/retrieval_service.py#L314)

## 6. 什么时候开始“整理回答”，什么时候才算答完

| 观察点 | 触发条件 | 表示什么 |
| --- | --- | --- |
| 界面显示“正在思考” | 收到 `turn.started` | 新的一轮模型调用已经开始。界面记录轮次和耗时。 |
| 界面显示“正在整理回答” | 收到助手的 `message.delta` | 模型已开始输出可见正文。此时该轮仍可能随后返回工具调用。 |
| 确认本轮类型 | 收到助手的 `message.completed` | 后端按 `has_tool_calls` 记轨迹：有调用为 `thinking`，没有为 `answer`。工具输入、结果和时长可查；模型的私有推理文本不在活动时间线中。 |
| 正常结束 | 一个常规轮次结束，`assistant.tool_calls` 为空 | 采用这一轮的正文，进入引用校正和落库。直接回答、请求澄清、说明证据不足都可以这样结束。 |
| 预算耗尽后结束 | 连续走完允许的常规轮次，最后一轮还有工具调用 | 先执行完这批工具，再追加系统收尾指令，用空工具表单独请求一次模型，要求基于手头结果作答并明确缺失信息。 |
| 成功结果可供界面定稿 | 收到 `run.completed` | 前端用服务端的规范正文和引用替换流式草稿。若失败或取消，则走独立终态。 |

**默认六轮指模型决策轮数。** 一轮可调用多个工具，所以工具执行次数可以超过六次。常见路径是第 1 轮搜、第 2 轮直接答，一共两次主循环模型请求；需要历史压缩或检索内部另有模型调用时，这些调用不计作主循环的轮次。配置类 `agent_max_steps` 的默认值是 6，编排文件里的常量 4 仅在设置对象缺少该字段时兜底。SDK 还支持工具显式返回 `terminate=True` 以提前结束；当前问答适配器构造的普通工具结果沿用 `False`。[运行时终止和强制收尾](../apps/api/sag_agent/runtime.py#L452) · [轮数设置](../apps/api/sag_api/core/config.py#L336) · [界面状态转换](../apps/web/lib/agent-run-activity.ts#L317)

**判断一轮结束后要不要继续搜**　[runtime.py L457–468](../apps/api/sag_agent/runtime.py#L457)

```python
for turn in range(1, max_turns + 1):
    assistant, duration_ms = await self._model_turn(agent, handle, tools, turn)
    if not assistant.tool_calls:
        await self._emit(
            handle,
            EventType.TURN_COMPLETED,
            turn=turn,
            payload={"tool_call_ids": [], "duration_ms": duration_ms},
        )
        return str(assistant.content or "")

    outcomes = await self._execute_tool_batch(handle, tools, assistant.tool_calls, turn)
```

没有 `tool_calls` 时，`return` 直接退出整个主循环，澄清问题也可以从这里返回。有 `tool_calls` 时，程序跳过这个返回点，执行 `_execute_tool_batch`。因此即使模型已经输出了一段自然语言，只要同轮还有函数调用，后端仍会处理这些调用。

**最后一次模型请求怎样收尾**　[runtime.py L505–520](../apps/api/sag_agent/runtime.py#L505)

```python
if agent.finalize_on_max_turns:
    handle.context.messages.append(AgentMessage(role="system", content=agent.final_instructions))
    assistant, duration_ms = await self._model_turn(
        agent,
        handle,
        ToolRegistry(),
        max_turns + 1,
    )
    await self._emit(
        handle,
        EventType.TURN_COMPLETED,
        turn=max_turns + 1,
        payload={"tool_call_ids": [], "duration_ms": duration_ms, "forced_final": True},
    )
    return str(assistant.content or "")
raise MaxTurnsExceeded(f"agent exceeded the maximum of {max_turns} turns")
```

`agent.final_instructions` 把任务改为根据现有结果给出答案并说明资料缺口。这里新建的 `ToolRegistry()` 为空，随后的模型请求拿不到任何工具声明。若常规预算为 6，这一请求的 `turn` 为 7；事件里的 `forced_final=True` 可以用来辨认这种收尾。

**界面为何会先显示“整理回答”**　[agent-run-activity.ts L423–428](../apps/web/lib/agent-run-activity.ts#L423)

```typescript
case "message.delta":
  return event.payload.role === "tool" ? steps : startAnswerStep(steps, event, now);
case "message.completed":
  return finishModelStep(steps, event, now);
case "run.completed":
  return settleActiveSteps(steps, now);
```

第一段正文触发 `startAnswerStep`，它会把当前轮次的活动步骤显示为“整理回答”。等到 `message.completed` 才能根据该轮有没有工具调用确定步骤类型。最后的 `run.completed` 表示整次运行完成。三个事件分别回答了“开始出字了吗”“这一轮做了什么”“整次问答结束了吗”。

### 收尾时如何核对引用

- **本地引用。** 服务端检查正文中的 `[n]` 是否对应本轮工具返回、同时带有 `source_id` 和 `chunk_id` 的证据，移除无法追溯的编号。有效编号按在正文中首次出现的顺序保留；同一编号重复使用只产生一张引用卡。如果正文有内容且得到了证据，但模型没有留下有效编号，最多附前三条，并标记为运行级来源 `mapped=false`，不把它们插到某句话后。[本地引用校正](../apps/api/sag_api/services/agent_tooling.py#L173)
- **外部引用。** 搜索、网页阅读和部分 MCP 工具返回的来源先按 HTTP(S) URL 规范化、去重，最多保留 12 条。工具确实返回过、且正文也写出的 URL 标记为论断级来源；只在工具结果中出现的标记为运行级来源。编号从保留的本地最大编号之后开始。仅在模型正文中出现的陌生 URL 不会因此成为已核验的来源卡。[外部引用构造](../apps/api/sag_api/services/agent_tooling.py#L254) · [最终结果组装](../apps/api/sag_api/services/agent_service.py#L255)
- **校验的边界。** 编号校正能回答“能否回到这个片段”，URL 匹配能回答“工具是否见过该地址”。一句结论能否由原文推出，仍取决于模型如何综合证据以及读者对原文的核对。提示词要求区分事实、推断、假设和证据缺口。[回答规范](../apps/api/sag_api/generation/prompt.py#L99)

**虚构编号和遗漏编号如何分别处理**　[agent_tooling.py L197–209](../apps/api/sag_api/services/agent_tooling.py#L197)

```python
def replace_reference(match: re.Match[str]) -> str:
    number = int(match.group(1))
    if number not in traceable:
        return ""
    if number not in used:
        used.append(number)
    return match.group(0)

canonical = _CITATION_REFERENCE.sub(replace_reference, answer).strip()
canonical = re.sub(r"[ \t]+([，。！？；：,.!?;:])", r"\1", canonical)
explicitly_mapped = set(used)
if canonical and traceable and not used:
    used = list(traceable)[:3]
```

`traceable` 是前面从真实工具结果建立的编号表。若本轮只有 `[1]`、`[2]` 两条证据，正文中的 `[9]` 会被替换为空字符串。若整篇有正文却没有任何有效编号，程序最多取前三条作为运行级来源。`explicitly_mapped` 在补选前就已保存，因此补选的卡片不会被标成某句话的出处。

## 7. 多轮记忆、重试和运行中断

| 场景 | 当前实现 |
| --- | --- |
| 用户继续追问 | 从本会话读取最近最多 200 条用户和助手消息，排除刚写入的当前问题，仅将角色和文本放回上下文。旧轮次的工具参数、引用卡、步骤和图片二进制不会逐项回灌。历史查询按角色过滤，未额外过滤失败或取消的助手正文。 |
| 历史超预算 | 阈值是本次生成模型上下文窗口的 40%，由 CJK 感知的 token 估算器计算。默认保留最近 8 条原文，早段最多取 12,000 字符请求模型总结为 400 字以内，保留事实、数字与未决事项。无可摘要旧段时保留近期原文；摘要不可用或失败时从最近消息往回装入预算。 |
| 用户点击“重新回答” | 聊天面板重新发送原问题，优先带回该条用户消息保存的 `source_scope`。已知的空范围表示恢复默认范围；老消息范围未知时沿用当前输入框选择。联网开关取重新发送时的界面状态，因此重试结果可能不同。 |
| 用户停止或模型失败 | 取消端点核对 Agent、会话和运行 ID，再取消活动任务。应用收到 `run.cancelled` 或 `run.failed` 时，保存当时已输出的文本、内部引用、步骤、状态和错误。若传输生成器提前退出，`finally` 会取消尚未结束的运行；连接已断开时不能保证终态事件已经送达或执行了同样的落库分支。 |
| 重新打开历史 | SQLite 中的助手消息保存最终正文、引用、步骤和初始提示预览。预览约 6,000 字符，图片以占位符显示，过长保留开头和尾部。SDK 的 `MemoryRunStore` 用于进程内事件回放，默认保留最多 1,000 个已完成运行；重启后可读的会话历史来自应用数据库。 |

实现入口：[历史加载与压缩](../apps/api/sag_api/services/agent_domain.py#L403) · [界面重试](../apps/web/components/features/chat/conversation-panel.tsx#L408) · [终态保存](../apps/api/sag_api/services/agent_service.py#L255) · [持久消息结构](../apps/api/sag_api/db/models/agent.py#L45) · [运行事件存储](../apps/api/sag_agent/store.py)

**历史预算在哪一步生效**　[agent_domain.py L548–563](../apps/api/sag_api/services/agent_domain.py#L548)

```python
history = await _history(session, thread.id, exclude_id=user_msg.id)
# 历史预算 = 上下文窗口的 40%（其余留给工具轮/回答）
from sag_api.services.chatbot_service import manager, operation

active = operation.get() or manager.snapshot()
history = await compress_history(history, llm=llm, budget_tokens=int(active.settings.llm_context_window * 0.4))
plan = build_ask_context(
    agent=agent,
    query=query,
    history=history,
    attachments=resolved or None,
    source_ids=source_ids,
)
plan.user_message_id = user_msg.id
plan.source_scope = source_scope
return plan
```

`exclude_id=user_msg.id` 避免当前问题同时在历史和当前输入里出现。`0.4` 乘的是本次连接快照的上下文窗口，压缩的是传给 `build_ask_context` 的历史副本。`source_ids` 和图片仍作为本轮独立参数传入，原会话记录继续保留。

**失败或取消后保存哪些内容**　[agent_service.py L295–315](../apps/api/sag_api/services/agent_service.py#L295)

```python
elif event.type in (EventType.RUN_FAILED, EventType.RUN_CANCELLED):
    # 失败/取消也写入 assistant 消息，保留会话错误历史（含已流出的 partial answer）。
    partial_text = "".join(partial_answer)
    canonical_answer, internal_citations = _finalize_answer_citations(
        partial_text,
        citations,
    )
    error_payload = payload.get("error") if isinstance(payload, Mapping) else None
    status = MessageStatus.CANCELLED if event.type == EventType.RUN_CANCELLED else MessageStatus.FAILED
    message_id = None
    if thread_id is not None:
        message_id = await persist_answer(
            session_factory,
            thread_id,
            canonical_answer,
            internal_citations,
            steps=trace,
            prompt_preview=frozen_prompt_preview,
            status=status,
            error=dict(error_payload) if isinstance(error_payload, Mapping) else None,
        )
```

收到失败或取消的终态时，宿主先拼接此前已流出的正文，再校正内部引用。对于有 `thread_id` 的站内聊天，`persist_answer` 一起保存部分正文、步骤、提示预览和状态。历史页面因而可以呈现一次未完成的回答，并知道它为何结束。

## 8. 三个问题，对照看实际路径

下表给出按源码推演的例子。首轮一栏按前述规则确定，后续路径举例说明模型可以怎样推进。

| 问题与条件 | 首轮 | 后续一种可能的路径 |
| --- | --- | --- |
| “推荐一下”，联网关 | `none` | 模型问“想推荐哪类资料，给谁使用？”。这一句澄清即可完成本次运行；用户补充后开启下一次运行。 |
| “验收需要哪些材料？”，已选 `@项目手册`，范围内有已发布文档 | 指定 `search_context` | 第一次搜到材料清单但缺少审批条件，模型可用“验收审批、签字、附件”再搜。下一轮若输出“验收需提交……[1]，审批条件是……[4]”且没有工具调用，即进入引用校正。两次搜索共享一套编号。 |
| “过去三个月这个项目发布了哪些版本？”，联网开、内置搜索已配置 | 指定 `get_time` | 根据时间锚点构造带绝对日期的 `web_search`。若摘要无法核对版本号，模型可用 `open_webpage` 读取正式发布记录，再整理有日期和链接的答案。若只有不完整的发布记录，应标出覆盖范围。 |

**用测试验证“预算一轮，模型调用两次”**　[test_agent_runtime.py L409–424](../apps/api/tests/test_agent_runtime.py#L409)

```python
async with AgentRuntime() as runtime:
    handle = runtime.run(
        Agent(
            name="limit",
            model=model,
            tools=(tool,),
            max_turns=1,
            finalize_on_max_turns=True,
        ),
        "go",
    )
    await collect(handle)
    result = await handle.result()

assert result.output == "forced final"
assert model.requests[1].tools == ()
```

这个测试前面定义的脚本模型先请求 `echo`，下一次才输出 `forced final`。`max_turns=1` 允许首轮调用工具，`model.requests[1]` 指第二次请求。最后两条断言同时检查答案内容和第二轮的空工具表。

## 9. 对外 API 和代码复核

**OpenAI 兼容入口。** `POST /api/v1/openai/{agent_id}/chat/completions` 将最后一条用户消息作为问题，取其他用户和助手文本作为历史，并复用同一个 Agent 循环。该入口传入 `thread_id=None`，由调用方管理历史；它直接调用 `build_ask_context`，不会执行 Web 会话的历史加载和压缩。当前请求模型没有 Web 聊天的 `web_enabled` 字段，调用编排时沿用 `knowledge_only=False` 默认值，因此两种入口的**默认工具范围不同**。非流式返回规范正文、用量和 `sag.citations`；兼容流按标准内容增量输出，结尾仅能补发可追加的后缀，已发出的文字无法撤回。[兼容端点](../apps/api/sag_api/api/v1/openai.py) · [原生 Web 端点](../apps/api/sag_api/api/v1/agents.py#L338)

**兼容接口如何复用同一个 Agent 循环**　[openai.py L90–101](../apps/api/sag_api/api/v1/openai.py#L90)

```python
def _events():
    # 无状态：thread_id=None → 不落库；复用同一 Agent 循环
    return agent_service.generate_stream(
        SessionLocal,
        plan=plan,
        agent=agent,
        thread_id=None,
        engine_manager=engine_manager,
        llm=llm,
        tool_registry=tool_registry,
        runtime=agent_runtime,
    )
```

兼容接口也调用 `generate_stream`，并提供相同类型的 LLM、工具注册表和运行时。关键实参是 `thread_id=None`，因此走到宿主的终态分支时会跳过会话消息落库。这里也省略了 `knowledge_only`，沿用该函数的默认值。

**搜索页的“组织回答”。** 搜索页也能依据检索结果合成一段回答。它有独立的合成函数、引用检查和摘录回退，与聊天 Agent 共享部分检索代码。分析聊天中的“继续查还是开始答”应追踪 `AgentRuntime._execute_loop`；分析搜索页中“取到候选后如何生成摘要”则应追踪 `stream_synthesize_search_answer`。[搜索页答案合成](../apps/api/sag_api/services/retrieval_service.py#L599) · [聊天决策循环](../apps/api/sag_agent/runtime.py#L452)

| 想复核的问题 | 最直接的证据 |
| --- | --- |
| 为什么这个问题先问时间、先检索，或直接回答？ | [首轮选择实现](../apps/api/sag_api/services/agent_tooling.py#L112) · [时效、澄清与直接回答测试](../apps/api/tests/test_agentic.py#L156) |
| 工具可以连续调用吗？最后一轮会不会还在搜？ | [主循环](../apps/api/sag_agent/runtime.py#L452) · [轮数耗尽后禁用工具的测试](../apps/api/tests/test_agent_runtime.py#L399) · [Web 流收尾测试](../apps/api/tests/test_ask_stream.py#L418) |
| 为什么同一问题在搜索页和问答页的证据可能不同？ | [Agent 检索默认策略测试](../apps/api/tests/test_agent_tools.py#L93) · [共享召回、不同排序路径](../apps/api/sag_api/services/retrieval_service.py#L314) |
| 为什么答案下方有资料卡，正文却没有对应编号？ | [内部与外部引用测试](../apps/api/tests/test_agentic.py#L308) · [引用卡 UI](../apps/web/components/features/chat/citation-block.tsx) |
| 为什么界面已显示“整理回答”，还会出现一次工具调用？ | [活动时间线的事件判定](../apps/web/lib/agent-run-activity.ts#L317) · [模型文本与工具调用的流式拼接](../apps/api/sag_api/generation/llm.py#L177) |

本文核对了当前源码，并在隔离的临时数据库中运行了 `test_agentic.py`、`test_agent_runtime.py`、`test_ask_stream.py` 和 `test_agent_tools.py`，共 **102 项通过**。这些测试覆盖路由、工具执行、强制收尾、取消、引用和流式事件；示例中的后续选词及回答内容仍由实际使用的模型决定。
