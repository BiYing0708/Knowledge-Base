import { createUserMessage, isAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import { z } from 'zod'
import { connect } from './connection.js'
import { historyMessages, registerTools, streamStep } from './native.js'

export const name = 'dsh-aim-qa'
export const inject = ['commands', 'llm', 'tools', 'approval', 'sessionProjections', 'attachments', 'systemPrompt']

const help = [
  '/aim [--agent ID] [--source ID]... [--web] 问题',
  '在当前 DSH 会话中流式作答，使用 AIM 助手的工具策略。默认关闭联网。',
  '也可直接询问知识库资料，模型可按需调用 aim_knowledge_qa。',
  '本机单用户版自动连接 AIM。外部工具通过 DSH 审批窗口逐次确认。',
  '/aim --cancel 停止本轮。/aim --status 检查连接。',
].join('\n')
const okay = text => ({ kind: 'success', text })
const fail = text => ({ kind: 'error', text })
const historyEvent = 'dsh-aim-qa/answered'
const historyDefinition = {
  key: 'aimQaHistory', stateVersion: 1,
  stateSchema: z.array(z.object({ namespace: z.string(), agentId: z.string(), query: z.string(), output: z.string() })),
  init: () => [],
  apply: (state, event) => event.type === historyEvent ? [...state.slice(-19), event.data] : state,
}

export function parseAimInput(rawInput) {
  let rest = rawInput.trim()
  let agentId = 'default'
  let webEnabled = false
  const sourceIds = []
  while (rest.startsWith('--')) {
    const match = /^(\S+)(?:\s+|$)/u.exec(rest)
    const option = match[1]
    rest = rest.slice(match[0].length)
    if (option === '--') break
    if (option === '--web') {
      webEnabled = true
      continue
    }
    if (option !== '--agent' && option !== '--source') throw new Error('未知选项 ' + option + '。输入 /aim --help 查看用法。')
    const id = /^(\S+)(?:\s+|$)/u.exec(rest)
    if (!id || id[1].startsWith('--')) throw new Error(option + ' 需要 ID。')
    rest = rest.slice(id[0].length)
    if (option === '--agent') agentId = id[1]
    else if (!sourceIds.includes(id[1])) sourceIds.push(id[1])
  }
  if (!rest) throw new Error('请输入问题。' + '\n' + help)
  return { query: rest, agentId, sourceIds, webEnabled }
}

export async function apply(ctx) {
  const histories = await ctx.sessionProjections.register(historyDefinition)
  const jobs = new Map()
  const currentInputs = new WeakMap()

  function release(job) {
    if (jobs.get(job.agent.session.id) !== job) return
    jobs.delete(job.agent.session.id)
    for (const dispose of job.dispose.reverse()) dispose()
    if (job.plan) job.client.close(job.plan)
  }
  async function prepare(agent, input, message, signal, current) {
    const sessionId = agent.session.id
    if (jobs.has(sessionId)) throw new Error('当前会话已有一轮 AIM 问答。')
    const job = { agent, input, message, turn: current?.turn, enteredAfter: current?.step ?? 0,
      dispose: [], pending: new Map(), controller: new AbortController() }
    jobs.set(sessionId, job)
    try {
      const selection = agent.model.current()
      if (!selection) throw new Error('请先选择支持工具调用的 DSH 模型。')
      job.client = await connect()
      const preparation = AbortSignal.any([signal, job.controller.signal])
      job.plan = await job.client.prepare({ ...input, signal: preparation })
      preparation.throwIfAborted()
      if (!Array.isArray(job.plan.tools) || !Number.isSafeInteger(job.plan.maxTurns) || job.plan.maxTurns < 1) {
        throw new Error('AIM 未返回有效的工具策略。')
      }
      if (jobs.get(sessionId) !== job || (current ? currentInputs.get(agent) !== current : agent.status !== 'idle')) {
        throw new Error('当前会话已开始处理其他输入，请重试。')
      }
      const history = histories.stateOf(agent.session).filter(item =>
        item.namespace === job.client.historyNamespace && item.agentId === input.agentId)
      job.messages = [...historyMessages(history, selection), message]
      registerTools(job, ctx.approval)
      if (!current) {
        job.queued = true
        agent.followup(message)
      }
    } catch (error) {
      release(job)
      throw error
    }
  }
  ctx.systemPrompt.section({ name: 'tool:dsh-aim-qa', order: 113, text:
    'For questions best answered from the configured AIM knowledge base, including looking up a document, ' +
    'a figure, a source citation, or a follow-up to an AIM answer, call aim_knowledge_qa by itself. ' +
    'It continues the current user turn with AIM retrieval and verification. Prefer this tool for knowledge-base Q&A ' +
    'when sag_search is also available. Use ordinary Harness tools for workspace operations and document management.' })
  ctx.tools.register({
    name: 'aim_knowledge_qa',
    description: 'Answer the current user question from the configured AIM knowledge base, with sources and figures.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(_args, exec) {
      const current = currentInputs.get(exec.agent)
      if (!current?.step || exec.parent) throw new Error('请在 Native 会话中提出知识库问题。')
      const query = current.message.content.map(block => block.text).join('\n').trim()
      await prepare(exec.agent, { query, agentId: 'default', sourceIds: [], webEnabled: false },
        current.message, exec.signal, current)
      return 'AIM 已接入本轮，将按助手配置检索资料并回答。'
    },
  }, { when: ({ agent }) => currentInputs.has(agent) && !jobs.has(agent.session.id) })
  ctx.effect(() => async () => {
    for (const job of [...jobs.values()]) {
      if (job.turn !== undefined) job.agent.cancel({ kind: 'user' }, { keepInbox: true })
      release(job)
    }
    await histories.dispose()
  })
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    if (message.source.kind === 'user' && message.content.length && message.content.every(block => block.type === 'text')) {
      currentInputs.set(agent, { message, turn })
    } else {
      currentInputs.delete(agent)
    }
    const job = jobs.get(agent.session.id)
    if (job?.message?.id === message.id) job.turn = turn
  })
  ctx.on('agent/pre-step', async ({ agent, turn, step, signal, messages }, next) => {
    const current = currentInputs.get(agent)
    if (current?.turn === turn) current.step = step
    else currentInputs.delete(agent)
    const job = jobs.get(agent.session.id)
    const decision = await next()
    if (job?.turn === turn && decision.kind === 'enter') {
      if (step > 1 && messages.some(m => m.source.kind === 'user')) {
        // DSH steering belongs to the user's new request. Retire this QA turn first.
        release(job)
      } else {
        job.step = step
        job.signal = signal
      }
    }
    return decision
  })
  ctx.on('llm/stream', (options, next) => {
    const job = jobs.get(options.sessionId)
    if (!job?.signal || job.signal !== options.signal || !isAgentLoopRequest(options)) return next()
    return streamStep(ctx.llm, job, options, ctx.attachments)
  })
  ctx.on('agent/turn-stopping', ({ agent, turn, signal }) => {
    const job = jobs.get(agent.session.id)
    if (job?.turn !== turn || signal.aborted || !job.finished || !job.citations?.length) return
    agent.session.append('dsh-aim-qa/citations', { turn, step: job.step, citations: job.citations })
    job.citations = undefined
  })
  ctx.on('session/event', (session, event) => {
    const job = jobs.get(session.id)
    if (event.type !== 'turn/end' || !job || job.turn !== event.data.turn) return
    try {
      if (job.finished && event.data.reason?.kind === 'completed') {
        const pair = { namespace: job.client.historyNamespace,
          agentId: job.input.agentId, query: job.input.query, output: job.answer }
        // Session observers cannot append recursively during publication.
        queueMicrotask(() => {
          try { session.append(historyEvent, pair) }
          catch { console.warn('[dsh-aim-qa] 无法保存本轮追问上下文。') }
        })
      }
    } finally { release(job) }
  })
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle') currentInputs.delete(agent)
    const job = jobs.get(agent.session.id)
    if (status === 'idle' && job?.queued) release(job)
  })
  ctx.commands.register({
    name: 'aim', description: '在对话中使用 AIM 工具策略和知识库',
    input: { hint: '[--agent ID] [--source ID] [--web] 问题' },
    handler: async ({ agent, rawInput, signal }) => {
      const raw = rawInput.trim()
      if (!raw || raw === '--help') return okay(help)
      const session = agent.session
      if (raw === '--cancel') {
        const job = jobs.get(session.id)
        if (!job) return fail('当前没有 AIM 问答。')
        job.controller.abort()
        if (job.turn !== undefined) agent.cancel({ kind: 'user' }, { keepInbox: true })
        else if (job.message) agent.inbox.remove(job.message.id)
        return okay('已请求停止。')
      }
      if (raw === '--status') {
        try {
          const client = await connect()
          const plan = await client.prepare({ query: '你好', signal })
          client.close(plan)
          return okay('AIM 已连接，问答身份已验证。')
        } catch (err) { return fail(err.message) }
      }
      if (jobs.has(session.id) || agent.status !== 'idle') return fail('请等待本轮结束，或先点击停止。')
      try {
        const input = parseAimInput(raw)
        const message = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: input.query }] })
        await prepare(agent, input, message, signal)
        return { kind: 'success' }
      } catch (err) {
        return fail(err.message)
      }
    },
  })
}
