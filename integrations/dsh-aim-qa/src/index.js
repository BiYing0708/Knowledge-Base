import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { createAimClient } from './client.js'
import { runQa } from './loop.js'
import { createDshModel } from './model.js'

export const name = 'dsh-aim-qa'
export const inject = ['commands', 'llm', 'sessionProjections']

const help = [
  '/aim [--agent ID] [--source ID]... [--web] 问题',
  '默认使用 AIM 默认助手，联网默认关闭。可重复 --source 限定本轮信源。',
  '需要批准时使用 /aim --approve ID 或 /aim --reject ID。/aim --cancel 停止当前问答。',
  '从 Harness 服务进程的 AIM_QA_BASE_URL 和 AIM_QA_TOKEN 读取连接设置。',
].join('\n')
const okay = text => ({ kind: 'success', text })
const fail = text => ({ kind: 'error', text })
const historyEvent = 'dsh-aim-qa/answered'
const pair = z.object({ namespace: z.string(), agentId: z.string(), query: z.string(), output: z.string() })
const historyDefinition = {
  key: 'aimQaHistory',
  stateVersion: 1,
  stateSchema: z.array(pair),
  init: () => [],
  apply(state, event) {
    if (event.type !== historyEvent) return state
    return [...state.slice(-19), event.data]
  },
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

function renderAnswer({ output, citations, steps }) {
  const sources = (citations ?? []).map(item => {
    if (item.kind === 'external') return [item.title, item.url].filter(Boolean).join(' · ')
    const title = [item.source_name, item.heading || item.filename].filter(Boolean).join(' · ')
    const location = [item.source_id && 'source_id=' + item.source_id, item.chunk_id && 'chunk_id=' + item.chunk_id].filter(Boolean).join(' · ')
    const snippet = item.snippet?.trim()
    const excerpt = snippet && (snippet.length > 200 ? snippet.slice(0, 200) + '…' : snippet)
    return [(item.n ? '[' + item.n + '] ' : '') + title, location, excerpt].filter(Boolean).join('\n')
  }).filter(Boolean)
  const states = { completed: '完成', denied: '已拒绝', failed: '失败' }
  const actions = (steps ?? []).map(step => step.name + '（' + (states[step.status] || step.status) + '）')
  return [output, sources.length && '来源\n' + sources.join('\n'), actions.length && '工具记录 · ' + actions.join(' → ')].filter(Boolean).join('\n\n')
}

// Slash commands run outside an Agent turn. DSH native approval requests require
// an open turn, so expose the exact pending operation as a paired human command.
function requestApproval(job, detail) {
  job.controller.signal.throwIfAborted()
  const id = randomUUID()
  let settle
  const decision = new Promise(resolve => { settle = resolve })
  const abort = () => settle(false)
  const timer = setTimeout(() => job.controller.abort(new Error('审批等待超时。')), 5 * 60_000)
  timer.unref?.()
  job.approval = { id, settle }
  job.controller.signal.addEventListener('abort', abort, { once: true })
  job.reply.resolve(okay([
    '等待批准 ' + detail.name, JSON.stringify(detail.arguments, null, 2),
    '/aim --approve ' + id, '/aim --reject ' + id,
  ].join('\n')))
  return decision.finally(() => {
    clearTimeout(timer)
    job.controller.signal.removeEventListener('abort', abort)
    job.approval = undefined
  })
}

async function waitForReply(job, signal) {
  const cancel = () => job.controller.abort(signal.reason)
  if (signal.aborted) cancel()
  else signal.addEventListener('abort', cancel, { once: true })
  try {
    return await job.reply.promise
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

export async function apply(ctx) {
  const histories = await ctx.sessionProjections.register(historyDefinition)
  const jobs = new Map()
  ctx.effect(() => async () => {
    const running = [...jobs.values()]
    for (const job of running) job.controller.abort(new Error('AIM 问答插件已卸载。'))
    await Promise.allSettled(running.map(job => job.done))
    await histories.dispose()
  })
  ctx.commands.register({
    name: 'aim',
    description: '使用当前 Harness 模型和 AIM 知识库工具进行问答',
    input: { hint: '[--agent ID] [--source ID] [--web] 问题' },
    handler: async ({ agent, rawInput, signal }) => {
      const text = rawInput.trim()
      if (!text || text === '--help') return okay(help)
      const session = agent.session
      const running = jobs.get(session.id)
      if (text === '--cancel') {
        if (!running) return fail('当前会话没有正在运行的 AIM 问答。')
        running.controller.abort(new Error('用户已取消 AIM 问答。'))
        await running.done
        return okay('已停止 AIM 问答。')
      }
      const decision = /^--(approve|reject)\s+(\S+)$/u.exec(text)
      if (decision) {
        const approval = running?.approval
        if (!approval || approval.id !== decision[2]) return fail('审批 ID 无效或已失效。')
        running.approval = undefined
        running.reply = Promise.withResolvers()
        approval.settle(decision[1] === 'approve')
        return waitForReply(running, signal)
      }
      if (running) return fail('当前会话已有 AIM 问答正在执行。可使用 /aim --cancel。')
      let input, client, model
      try {
        input = parseAimInput(text)
        client = createAimClient({})
        model = createDshModel(ctx.llm, agent)
      } catch (error) {
        return fail(error.message)
      }
      const namespace = client.historyNamespace
      const history = histories.stateOf(session).filter(item => item.namespace === namespace && item.agentId === input.agentId).flatMap(item => [
        { role: 'user', content: item.query }, { role: 'assistant', content: item.output },
      ])
      const job = { controller: new AbortController(), reply: Promise.withResolvers() }
      jobs.set(session.id, job)
      job.done = (async () => {
        try {
          const answer = await runQa({
            ...input, client, model, history, signal: job.controller.signal,
            approve: detail => requestApproval(job, detail),
          })
          job.controller.signal.throwIfAborted()
          const rendered = renderAnswer(answer)
          session.append(historyEvent, { namespace, agentId: input.agentId, query: input.query, output: answer.output })
          job.reply.resolve(okay(rendered))
        } catch (error) {
          job.reply.resolve(fail(job.controller.signal.reason?.message || error.message))
        } finally {
          jobs.delete(session.id)
        }
      })()
      return waitForReply(job, signal)
    },
  })
}
