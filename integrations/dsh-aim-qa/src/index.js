import Schema from '@deepseek-ai/schemastery'
import { AimClient } from './client.js'
import { openAimMetadata } from './session-events.js'
import { registerMetadataApi } from './metadata-api.js'
import { installNative } from './native.js'
import { parseQuestion } from './input.js'
import { answerBlocks, makeActivity, prepareCitations } from './presentation.js'

export const name = 'dsh-aim-qa'
export const inject = ['commands', 'llm', 'tools', 'approval', 'storageDomain', 'attachments', 'systemPrompt', 'sessions']
export const Config = Schema.object({
  baseUrl: Schema.string().default('http://127.0.0.1:8000').description('AIM API 地址').volatile(),
  name: Schema.string().default('').description('本地姓名模式：填写 AIM 网页使用的姓名').volatile(),
  email: Schema.string().default('').description('密码模式：个人 AIM 邮箱').volatile(),
  password: Schema.string().role('secret').default('').description('密码模式：个人 AIM 密码').volatile(),
  agentId: Schema.string().default('default').description('AIM 助手 ID，default 使用默认助手').volatile(),
})

const help = [
  '/aim [--agent ID] [--source ID]... [--web] 问题',
  '直接问知识库问题也可以自动调用 AIM；同一会话可连续追问。',
  '在插件设置中填写 AIM 地址和网页端登录身份。默认只使用知识库，本轮可用 --web 开启联网。',
  '/aim --status 检查账号和助手。 /aim --cancel 停止本轮问答。',
].join('\n')

export async function apply(ctx, config) {
  const metadata = await openAimMetadata(ctx)
  registerMetadataApi(ctx, metadata)
  let activeClient, lastConfig
  function clientForSettings() {
    const values = { baseUrl: config.baseUrl.get(), name: config.name.get(),
      email: config.email.get(), password: config.password.get() }
    if (!activeClient || Object.keys(values).some(key => values[key] !== lastConfig[key])) {
      activeClient = new AimClient(values)
      lastConfig = values
    }
    return activeClient
  }
  const hooks = {
    defaults: { webEnabled: false, sourceIds: [] },
    hasAimTurn(sessionId, turn) {
      const record = metadata.snapshot(sessionId, turn)
      return record.activities.length > 0 || record.citations.length > 0
    },
    async *run(context) {
      const { agent, input, signal } = context
      const client = clientForSettings()
      const user = await client.identity(signal)
      const assistant = await client.agent(input.agentId || config.agentId.get() || 'default', signal)
      const accountAgent = JSON.stringify([client.baseUrl, user.id, assistant.id])
      let threadId = await metadata.thread(agent.session.id, accountAgent)
      async function newThread() {
        const thread = await client.createThread(assistant.id, input.query.slice(0, 80), signal)
        if (!thread?.id) throw new Error('AIM 未返回新会话 ID。')
        await metadata.bind(agent.session.id, accountAgent, thread.id)
        return thread.id
      }
      const reused = Boolean(threadId)
      threadId ||= await newThread()
      context.client = client
      let runId, terminal = false, received = false
      const cancelRemote = () => {
        if (runId && !terminal) void client.cancel(assistant.id, threadId, runId).catch(() => {})
      }
      signal.addEventListener('abort', cancelRemote, { once: true })
      async function* events() {
        const body = { query: input.query, source_ids: input.sourceIds, web_enabled: input.webEnabled === true }
        for await (const event of client.ask(assistant.id, threadId, body, signal)) {
          received = true
          runId = event.run_id
          terminal = ['run.completed', 'run.failed', 'run.cancelled'].includes(event.type)
          if (event.type === 'tool.approval_required') {
            // Display the pending activity before waiting on the user's native approval dialog.
            yield event
            const { tool_call_id: callId, name, label, reason } = event.payload
            const decision = await ctx.approval.request({ agent, toolName: name,
              reason: [label || name, reason].filter(Boolean).join(' · '), signal })
            signal.throwIfAborted()
            await client.decide(assistant.id, threadId, runId, callId, decision === 'allowed-once', '用户未批准执行', signal)
          } else yield event
        }
      }
      try {
        try { yield* events() }
        catch (error) {
          // The user can delete a thread from AIM Web while its DSH session still exists.
          if (!reused || received || error.status !== 404 || !error.message.includes('会话不存在')) throw error
          threadId = await newThread()
          yield* events()
        }
      } finally {
        signal.removeEventListener('abort', cancelRemote)
        if (!signal.aborted) cancelRemote()
        if (!terminal && received) await metadata.activity(agent.session.id, context.turn, {
          kind: 'terminal', status: signal.aborted ? 'cancelled' : 'error',
        })
      }
    },
    async onEvent(event, context) {
      const { agent, client, turn, signal } = context
      const activity = makeActivity(event)
      if (activity) await metadata.activity(agent.session.id, turn, activity)
      if (event.type === 'run.completed' && event.payload.citations?.length) {
        const citations = await prepareCitations(event.payload.citations, client.chunk.bind(client), signal)
        context.citations = citations
        if (citations.length) await metadata.citations(agent.session.id, turn, citations)
      }
    },
    answerBlocks(body, citations, { client, input, signal, citations: prepared }) {
      const sourceIds = [...new Set([...citations.map(item => item?.source_id).filter(Boolean), ...(input.sourceIds || [])])]
      return answerBlocks(body, { apiBase: client.baseUrl, sourceIds, citations: prepared, readImage: client.image.bind(client) }, ctx.attachments, signal)
    },
  }
  const native = await installNative(ctx, hooks)
  ctx.commands.register({
    name: 'aim', description: '使用 AIM 网页助手回答知识库问题',
    input: { hint: '[--agent ID] [--source ID] [--web] 问题' },
    handler: async ({ agent, rawInput, signal }) => {
      const input = rawInput.trim()
      try {
        if (!input || input === '--help') return { kind: 'success', text: help }
        if (input === '--status') {
          const client = clientForSettings()
          const user = await client.identity(signal)
          const assistant = await client.agent(config.agentId.get() || 'default', signal)
          return { kind: 'success', text: 'AIM 已连接 · ' + user.name + ' · ' + assistant.name }
        }
        if (input === '--cancel') return native.cancel(agent)
          ? { kind: 'success', text: '已请求停止本轮问答。' } : { kind: 'error', text: '当前没有 AIM 问答。' }
        native.start(agent, parseQuestion(input))
        return { kind: 'success' }
      } catch (error) { return { kind: 'error', text: error.message } }
    },
  })
}
