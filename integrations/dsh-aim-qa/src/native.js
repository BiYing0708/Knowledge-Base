import { replayLegacyAimImages } from './replay.js'

// DSH 0.2.2-rc.5. The Agent loop owns assistant messages and their replay.
// Only intercept its marked request for the exact session and turn signal.
const textBlock = text => ({ type: 'text', text })

function failureMessage(event) {
  const reason = event.payload.error?.message
  return reason || (event.type === 'run.cancelled' ? 'AIM 已取消本轮问答。' : 'AIM 问答失败。')
}

export async function* relayAnswer(context, hooks, onFailure) {
  const { signal } = context
  let displayed = ''
  let terminal = false
  let committed = false
  let partial = ''
  let cancelled = false
  try {
    for await (const event of hooks.run(context)) {
      signal.throwIfAborted()
      if (terminal) throw new Error('AIM 在终止事件后继续返回数据。')
      const { payload } = event
      await hooks.onEvent?.(event, context)
      signal.throwIfAborted()
      if (event.type === 'message.delta' && payload.role === 'assistant' && typeof payload.delta === 'string') {
        displayed += payload.delta
        if (payload.delta) yield { type: 'text-delta', index: 0, text: payload.delta }
      } else if (event.type === 'run.completed') {
        if (typeof payload.output !== 'string') throw new Error('AIM 完成事件缺少最终正文。')
        terminal = true
        partial = payload.output
        const blocks = hooks.answerBlocks
          ? await hooks.answerBlocks(payload.output, payload.citations ?? [], context)
          : [textBlock(payload.output)]
        signal.throwIfAborted()
        // A block-end is authoritative for its index, including when the web
        // Agent renumbers citations or the first Markdown block becomes an image.
        for (const [index, block] of blocks.entries()) {
          // The UI reads the attachment, while DeepSeek projects the offloaded
          // reference to text before checking the roles of input images.
          yield { type: 'block-end', index, block: block.type === 'image' ? { ...block, offloaded: true } : block }
        }
        committed = true
      } else if (event.type === 'run.failed' || event.type === 'run.cancelled') {
        partial = typeof payload.partial_output === 'string' ? payload.partial_output : displayed
        cancelled = event.type === 'run.cancelled'
        throw new Error(failureMessage(event))
      }
    }
    signal.throwIfAborted()
    if (!terminal) throw new Error('AIM 连接中断，未收到本轮完成事件。')
  } catch (error) {
    // The host already commits the open stream prefix on a user cancellation.
    // For a server error settle the prefix first, then fail the owning turn at
    // its stopping boundary. An assistant/attempt alone hides partial text.
    signal.throwIfAborted()
    if (!partial) partial = displayed
    onFailure(error instanceof Error ? error : new Error(String(error)), cancelled)
    if (partial && !committed) yield { type: 'block-end', index: 0, block: textBlock(partial) }
    if (!partial && !cancelled) throw error
  }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

export async function installNative(ctx, hooks) {
  const { createUserMessage, isAgentLoopRequest } = await import('@deepseek-ai/dsh-llm')
  const active = new Map()
  const inputs = new WeakMap()

  function release(job) {
    if (active.get(job.agent.session.id) === job) {
      active.delete(job.agent.session.id)
      job.controller.abort()
    }
  }

  function reserve(agent, input, message, turn) {
    if (active.has(agent.session.id)) throw new Error('本会话已有 AIM 问答进行中。')
    const job = { agent, input, message, turn, controller: new AbortController() }
    active.set(agent.session.id, job)
    return job
  }

  function start(agent, input) {
    if (agent.status !== 'idle') throw new Error('请等待当前回合结束，或先停止本轮。')
    if (!agent.model.current()) throw new Error('请先在 DSH 会话中选择已注册的模型。')
    const message = createUserMessage({ source: { kind: 'user' }, content: [textBlock(input.query)] })
    const job = reserve(agent, input, message)
    try {
      agent.followup(message)
    } catch (error) {
      release(job)
      throw error
    }
  }

  function cancel(agent) {
    const job = active.get(agent.session.id)
    if (!job) return false
    if (job.turn !== undefined) agent.cancel({ kind: 'user' }, { keepInbox: true })
    else agent.inbox.remove(job.message.id)
    release(job)
    return true
  }

  ctx.systemPrompt.section({ name: 'tool:dsh-aim-qa', order: 113, text:
    'Use aim_knowledge_qa by itself for questions about the AIM knowledge base, finding a document or figure, ' +
    'requesting source citations, or following up an AIM answer. It gives the final answer in this same turn. ' +
    'Prefer it to sag_search for knowledge-base Q&A. Use ordinary Harness tools for unrelated workspace operations.' })
  ctx.tools.register({
    name: 'aim_knowledge_qa',
    description: 'Answer the current knowledge-base question or follow-up using the AIM web Agent, including sources and figures.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: { type: 'string' }, render: (_args, value) => [textBlock(value)] },
    execute(_args, exec) {
      const current = inputs.get(exec.agent)
      if (!current?.step || exec.parent) throw new Error('请在 DSH Native 会话中提出知识库问题。')
      const query = current.message.content.map(block => block.text).join('\n').trim()
      reserve(exec.agent, { ...hooks.defaults, query }, current.message, current.turn)
      return '本轮已交给 AIM 知识库助手。'
    },
  }, { when: ({ agent }) => inputs.has(agent) && !active.has(agent.session.id) })

  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    if (message.source.kind === 'user') {
      inputs.delete(agent)
      if (message.content.length && message.content.every(block => block.type === 'text')) {
        inputs.set(agent, { message, turn })
      }
    }
    const job = active.get(agent.session.id)
    if (job?.message.id === message.id) job.turn = turn
  })
  ctx.on('agent/pre-step', async ({ agent, turn, step, signal, messages }, next) => {
    const current = inputs.get(agent)
    if (current?.turn === turn) current.step = step
    else inputs.delete(agent)
    const decision = await next()
    const job = active.get(agent.session.id)
    if (job?.turn === turn && decision.kind === 'enter') {
      if (job.dispatched || (step > 1 && messages.some(message => message.source.kind === 'user'))) release(job)
      else {
        job.step = step
        job.signal = signal
      }
    }
    return decision
  })
  ctx.on('llm/stream', (request, next) => {
    if (!isAgentLoopRequest(request)) return next()
    const job = active.get(request.sessionId)
    if (!job?.signal || job.signal !== request.signal) {
      return replayLegacyAimImages(request, next, ctx, hooks.hasAimTurn)
    }
    if (job.dispatched) throw new Error('本轮 AIM 已提交，无法重复发送。')
    job.dispatched = true
    const context = {
      agent: job.agent, input: job.input, turn: job.turn, step: job.step,
      signal: AbortSignal.any([job.signal, job.controller.signal]),
    }
    return relayAnswer(context, hooks, (error, cancelled) => {
      job.failure = error
      job.cancelled = cancelled
    })
  })
  ctx.on('agent/turn-stopping', ({ agent, turn }) => {
    const job = active.get(agent.session.id)
    if (job?.turn !== turn || !job.failure) return
    if (job.cancelled) agent.cancel({ kind: 'user' }, { keepInbox: true })
    else throw job.failure
  })
  ctx.on('session/event', (session, event) => {
    const job = active.get(session.id)
    if (job && event.type === 'turn/end' && event.data.turn === job.turn) release(job)
  })
  ctx.on('agent/status', ({ agent, status }) => {
    if (status !== 'idle') return
    inputs.delete(agent)
    const job = active.get(agent.session.id)
    if (job) release(job)
  })
  ctx.effect(() => () => {
    for (const job of [...active.values()]) cancel(job.agent)
  })
  return { start, cancel }
}
