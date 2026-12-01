import { BlockAssembler, createAssistantMessage, createToolResultMessage } from '@deepseek-ai/dsh-llm'

const textBlock = text => ({ type: 'text', text })

function requestMessage(message, selection) {
  if (message.role === 'user') return { role: 'user', content: [textBlock(message.content)] }
  if (message.role === 'tool') {
    return createToolResultMessage({ callId: message.toolCallId, content: [textBlock(message.content)] })
  }
  if (message.role !== 'assistant') throw new Error('Unsupported AIM conversation role')
  if (message.meta) return message.meta
  const content = message.content ? [textBlock(message.content)] : []
  for (const call of message.toolCalls ?? []) {
    content.push({ type: 'tool-call', id: call.id, name: call.name, arguments: JSON.stringify(call.arguments) })
  }
  return createAssistantMessage({ content, source: { provider: selection.provider, model: selection.model } })
}

/** Make one provider request with exactly the tools selected for this step. */
export function createDshModel(llm, agent) {
  const selection = agent.model.current()
  if (!selection) throw new Error('请先在 Harness 中为当前会话选择模型。')
  return async ({ messages, tools, signal }) => {
    const system = messages.filter(message => message.role === 'system').map(message => message.content).join('\n\n')
    const assembler = new BlockAssembler()
    const stream = llm.stream({
      ...selection,
      sessionId: agent.session.id,
      signal,
      system,
      messages: messages.filter(message => message.role !== 'system').map(message => requestMessage(message, selection)),
      tools: tools.map(({ name, description, parameters }) => ({ name, description, parameters })),
    })
    let finished = false
    for await (const chunk of stream) {
      signal?.throwIfAborted()
      assembler.push(chunk)
      if (chunk.type === 'finish') finished = true
    }
    signal?.throwIfAborted()
    if (!finished) throw new Error('Harness 模型连接在返回结束事件前中断。')
    const finish = assembler.finish
    if (finish.kind === 'error' || finish.kind === 'aborted') throw new Error(finish.failure.message)
    if (finish.kind === 'max-tokens') throw new Error('Harness 模型输出达到令牌上限，请缩小问题范围后重试。')
    const meta = assembler.message({ provider: selection.provider, model: selection.model, replayState: assembler.replayState })
    const toolCalls = meta.content.filter(block => block.type === 'tool-call').map(block => {
      let args = block.arguments
      try {
        args = JSON.parse(block.arguments)
      } catch {
        // Leave malformed JSON unparsed so the policy loop can request a
        // corrected response before admitting any call in this batch.
      }
      return { id: block.id, name: block.name, arguments: args }
    })
    return { content: meta.content.filter(block => block.type === 'text').map(block => block.text).join(''), toolCalls, meta }
  }
}
