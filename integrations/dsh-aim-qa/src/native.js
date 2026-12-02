import { isDeepStrictEqual } from 'node:util'
import { BlockAssembler, createAssistantMessage } from '@deepseek-ai/dsh-llm'
import { choiceForStep, FINAL_INSTRUCTION, responseProblem } from './loop.js'
import { answerBlocks } from './images.js'

const text = value => ({ type: 'text', text: value })
const visibleName = name => 'aim_' + name

export function registerTools(job, approval) {
  for (const tool of job.plan.tools) {
    job.dispose.push(job.agent.ctx.tools.register({
      name: visibleName(tool.name), description: tool.description, parameters: tool.parameters,
      output: { schema: { type: 'string' }, render: (_args, value) => [text(value)] },
      async execute(args, exec) {
        const call = job.pending.get(exec.callId)
        if (exec.agent !== job.agent || !call || call.name !== tool.name || call.used ||
            !isDeepStrictEqual(JSON.parse(JSON.stringify(args)), call.arguments)) {
          throw new Error('此调用不在当前 AIM 问答步骤内。')
        }
        call.used = true
        const approved = tool.requiresApproval && await approval.request({
          agent: job.agent, callId: exec.callId, toolName: visibleName(tool.name),
          reason: 'AIM 请求执行外部工具 ' + tool.name, signal: exec.signal,
        }) === 'allowed-once'
        if (tool.requiresApproval && !approved) throw new Error('该工具调用未获用户批准，未执行。')
        const result = await job.client.execute({ runId: job.plan.runId, name: call.name,
          arguments: args, approved, signal: exec.signal })
        if (result.isError) throw new Error(result.content)
        return result.content
      },
    }, { when: () => job.turn !== undefined && !job.finished }))
  }
}

function addToolResults(job, boundary) {
  if (!job.pending.size) return
  // Only results following THIS assistant batch may enter AIM's private history.
  const lastAssistant = boundary.findLastIndex(message => message.role === 'assistant')
  const results = boundary.slice(lastAssistant + 1).filter(message => message.role === 'tool')
  for (const id of job.pending.keys()) {
    const result = results.find(message => message.source.callId === id)
    if (!result) throw new Error('DSH 未提交上一步的工具结果。')
    job.messages.push(result)
  }
  job.pending.clear()
}

function parseCall(block) {
  let args
  try { args = JSON.parse(block.arguments) } catch { /* The policy validator requests a retry. */ }
  return { id: block.id, name: block.name, arguments: args }
}

export async function* streamStep(llm, job, request, attachments) {
  const { plan, client } = job
  const { provider, model, reasoningEffort, maxTokens, sessionId, signal } = request
  const policyStep = job.step - job.enteredAfter
  const finalStep = policyStep > plan.maxTurns
  const choice = finalStep ? 'none' : policyStep === 1 ? plan.initialToolChoice : 'auto'
  const policy = choiceForStep(choice, plan.tools)
  if (policy.tools.length && request.tools?.some(tool => tool.name === 'run_code') &&
      !request.tools.some(tool => tool.name === visibleName(policy.tools[0].name))) {
    throw new Error('请在 DSH 中选择原生工具（Native）会话后再使用 /aim。')
  }
  addToolResults(job, request.messages)
  let correction = ''
  let index = 0
  for (let attempt = 0; attempt < 2; attempt++) {
    const assembler = new BlockAssembler()
    const streamed = new Map()
    const reasoningIndex = index++
    const textIndex = index++
    let shownText = ''
    let sawFinish = false
    let usage
    for await (const chunk of llm.stream({
      provider, model, reasoningEffort, maxTokens, sessionId, signal,
      system: [plan.systemPrompt, finalStep ? FINAL_INSTRUCTION : policy.instruction, correction].filter(Boolean).join('\n\n'),
      messages: job.messages, tools: policy.tools.map(({ name, description, parameters }) => ({ name, description, parameters })),
    })) {
      signal?.throwIfAborted()
      assembler.push(chunk)
      if (chunk.type === 'finish') sawFinish = true
      if (chunk.type === 'usage') usage = chunk
      const kind = chunk.type === 'block-end' ? chunk.block.type :
        chunk.type === 'text-delta' ? 'text' : chunk.type === 'reasoning-delta' ? 'reasoning' : undefined
      if (kind !== 'reasoning' && (kind !== 'text' || policy.mustCall)) continue
      const previous = streamed.get(chunk.index) || ''
      const value = chunk.type === 'block-end' ? chunk.block.text : previous + chunk.text
      const delta = value.startsWith(previous) ? value.slice(previous.length) : ''
      streamed.set(chunk.index, value)
      if (!delta) continue
      if (kind === 'text') shownText += delta
      yield { type: kind === 'text' ? 'text-delta' : 'reasoning-delta',
        index: kind === 'text' ? textIndex : reasoningIndex, text: delta }
    }
    signal?.throwIfAborted()
    if (!sawFinish) {
      yield { type: 'finish', reason: { kind: 'error', failure: {
        code: 'STREAM_CLOSED', message: '模型连接在返回结束事件前中断。',
      } } }
      return
    }
    const finish = assembler.finish
    if (finish.kind === 'error' || finish.kind === 'aborted') {
      // The host owns retry budgets, cancellation, and settlement of partial streams.
      yield { type: 'finish', reason: finish }
      return
    }
    if (finish.kind === 'max-tokens') throw new Error('模型达到输出上限，请缩小问题范围。')
    const meta = assembler.message({ provider, model, replayState: assembler.replayState })
    const content = meta.content.filter(b => b.type === 'text').map(b => b.text).join('')
    const toolCalls = meta.content.filter(b => b.type === 'tool-call').map(parseCall)
    const problem = responseProblem({ content, toolCalls }, policy.tools, policy.mustCall)
    if (problem) {
      correction = '上一次生成未通过策略校验：' + problem + ' 请重新生成本步。'
      if (shownText || attempt === 1) throw new Error(correction)
      continue
    }
    if (usage) yield usage
    if (toolCalls.length) {
      if (content.trim()) yield { type: 'block-end', index: textIndex, block: text(content) }
      job.messages.push(meta)
      for (const call of toolCalls) {
        job.pending.set(call.id, call)
        yield { type: 'block-end', index: index++, block: { type: 'tool-call', id: call.id,
          name: visibleName(call.name), arguments: JSON.stringify(call.arguments) } }
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      const answer = await client.finalize({ runId: plan.runId, output: content, signal })
      signal?.throwIfAborted()
      if (typeof answer.output !== 'string') throw new Error('AIM 引用校验未返回正文。')
      const rendered = answer.output
      if (rendered.startsWith(shownText) && rendered.length > shownText.length) {
        yield { type: 'text-delta', index: textIndex, text: rendered.slice(shownText.length) }
      }
      const blocks = await answerBlocks(rendered, client.imageAccess(plan.runId), attachments, signal)
      signal?.throwIfAborted()
      for (const [position, block] of blocks.entries()) {
        yield { type: 'block-end', index: position === 0 ? textIndex : index++, block }
      }
      job.answer = answer.output
      job.citations = answer.citations
      job.finished = true
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    return
  }
}

export function historyMessages(history, selection) {
  return history.flatMap(item => [
    { role: 'user', content: [text(item.query)] },
    createAssistantMessage({ content: [text(item.output)], source: selection }),
  ])
}
