/** Run one isolated QA turn using only the tool capabilities granted by AIM. */
export const FINAL_INSTRUCTION = '工具轮数已用尽。请根据本轮已有证据给出最终回答，明确说明缺失的信息。'

function scopedMessages(messages, instruction) {
  if (!instruction) return [...messages]
  const [system, ...history] = messages
  return [{ ...system, content: [system.content, instruction].filter(Boolean).join('\n\n') }, ...history]
}

export function choiceForStep(choice, tools) {
  if (choice === 'none') return { tools: [], instruction: '', mustCall: false }
  if (choice === 'auto') return { tools, instruction: '', mustCall: false }
  if (choice === 'required' && tools.length > 0) {
    return { tools, instruction: '本步必须调用至少一个可用工具。', mustCall: true }
  }
  const name = choice?.type === 'function' && choice.function?.name
  const target = tools.find(tool => tool.name === name)
  if (!target) throw new Error('AIM 返回的首轮工具策略与可用工具不一致')
  return { tools: [target], instruction: `本步必须调用工具 ${name}，请为它生成合适的参数。`, mustCall: true }
}

export function responseProblem(response, allowed, mustCall) {
  if (!response || typeof response.content !== 'string' || !Array.isArray(response.toolCalls)) {
    return '需要有效的助手消息和工具调用列表。'
  }
  if (!response.toolCalls.length) {
    if (mustCall) return '本步尚未调用要求的工具。'
    return response.content.trim() ? null : '回答正文为空。'
  }
  // Result messages refer to calls in the preceding assistant message. Some
  // adapters reuse short IDs when a new model request starts.
  const ids = new Set()
  for (const call of response.toolCalls) {
    if (!call || !allowed.some(tool => tool.name === call.name)) return '只能调用本步提供的工具。'
    if (typeof call.id !== 'string' || !call.id.trim() || ids.has(call.id)) return '每个调用需要唯一的调用 ID。'
    ids.add(call.id)
    if (!call.arguments || typeof call.arguments !== 'object' || Array.isArray(call.arguments)) {
      return '工具参数必须是 JSON 对象。'
    }
  }
  return null
}

// Even a pending approval callback that ignores its signal must release the turn on cancel.
function cancellable(signal, operation) {
  signal?.throwIfAborted()
  if (!signal) return operation()
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    Promise.resolve().then(() => {
      signal.throwIfAborted()
      return operation()
    }).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

async function modelStep({ model, messages, tools, choice, finalStep, signal }) {
  const policy = choiceForStep(choice, tools)
  const instruction = finalStep ? FINAL_INSTRUCTION : policy.instruction
  let correction = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const request = {
      messages: scopedMessages(messages, [instruction, correction].filter(Boolean).join('\n')),
      tools: policy.tools,
      choice,
      signal,
    }
    const response = await cancellable(signal, () => model(request))
    signal?.throwIfAborted()
    const problem = responseProblem(response, policy.tools, policy.mustCall)
    if (!problem) return response
    correction = `上一次生成未通过策略校验：${problem} 请重新生成本步。`
  }
  throw new Error(`模型连续两次未按 AIM 策略作答。${correction}`)
}

/**
 * model receives the selected DSH model's messages, tool schemas and effective choice.
 * client owns per-run HTTP credentials and the verified evidence ledger.
 * History contains only completed QA user/assistant text from this conversation.
 * onEvent receives tool activity. Only the returned output is publishable as the answer.
 */
export async function runQa({
  client, model, query, agentId, sourceIds = [], webEnabled = false,
  history = [], signal, approve, onEvent,
}) {
  if (typeof query !== 'string' || !query.trim()) throw new Error('请输入知识库问题')
  if (!Array.isArray(history) || !history.every(item => item &&
    ['user', 'assistant'].includes(item.role) && typeof item.content === 'string')) {
    throw new Error('问答历史仅支持已完成的用户或助手文本')
  }
  signal?.throwIfAborted()
  const plan = await client.prepare({ query, agentId, sourceIds, webEnabled, signal })
  const { runId } = plan
  try {
    if (!Array.isArray(plan.tools) || !Number.isSafeInteger(plan.maxTurns) || plan.maxTurns < 1) {
      throw new Error('AIM 返回的工具清单或轮数预算无效')
    }
    const messages = [
      { role: 'system', content: plan.systemPrompt },
      ...history.map(({ role, content }) => ({ role, content })),
      { role: 'user', content: query },
    ]
    const toolsByName = new Map(plan.tools.map(tool => [tool.name, tool]))
    const steps = []
    for (let turn = 1; turn <= plan.maxTurns + 1; turn++) {
      const finalStep = turn > plan.maxTurns
      const choice = finalStep ? 'none' : turn === 1 ? plan.initialToolChoice : 'auto'
      const response = await modelStep({ model, messages, tools: plan.tools, choice, finalStep, signal })
      if (!response.toolCalls.length) {
        const result = await cancellable(signal, () => client.finalize({ runId, output: response.content, signal }))
        signal?.throwIfAborted()
        return { output: result.output, citations: result.citations, steps }
      }

      messages.push({ ...response, role: 'assistant' })
      // Execute in the same order as the model. Each evidence response allocates
      // citation numbers after the preceding accepted response.
      for (const call of response.toolCalls) {
        signal?.throwIfAborted()
        const tool = toolsByName.get(call.name)
        const invocation = { runId, toolCallId: call.id, name: call.name, arguments: call.arguments, signal }
        const activity = { turn, toolCallId: call.id, name: call.name }
        await onEvent?.({ type: 'tool.start', ...activity })
        let approved = false
        if (tool.requiresApproval) {
          approved = await cancellable(signal, () => approve?.(invocation)) === true
        }
        let status = 'denied'
        let content = '该工具调用未获用户批准，未执行。'
        if (!tool.requiresApproval || approved) {
          const result = await cancellable(signal, () => client.execute({ ...invocation, approved }))
          if (typeof result?.content !== 'string') throw new Error(`工具 ${call.name} 返回了无效的结果`)
          status = result.isError ? 'failed' : 'completed'
          content = result.content
        }
        signal?.throwIfAborted()
        messages.push({ role: 'tool', name: call.name, toolCallId: call.id, content })
        const step = { ...activity, status }
        steps.push(step)
        await onEvent?.({ type: 'tool.end', ...step })
      }
    }
    throw new Error('问答超出了服务器分配的轮数')
  } finally {
    await client.close?.({ runId })
  }
}
