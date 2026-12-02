// Loaded only by the isolated smoke-test profile. Model responses are deterministic.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'

export const name = 'aim-qa-smoke'
export const inject = ['agents', 'llm', 'commands', 'appReady', 'appExit', 'attachments']
const live = process.env.AIM_QA_CHECK_LIVE === '1'
const tool = live ? 'get_time' : 'source_lookup'
const observed = []
const imageUrl = '/api/v1/sources/first/assets/manual.assets/images/check.png?publication=one'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64')
let forcePolicyRetry = !live
const interruptedSteps = new Set()
let decision = 'allowed-once'

class Adapter extends LlmAdapter {
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream(request) {
    assert.equal(request.provider, 'aim-qa-smoke')
    if (request.tools?.some(t => t.name === 'aim_knowledge_qa')) {
      const question = request.messages.findLast(m => m.role === 'user' && m.source.kind === 'user')
        ?.content.find(b => b.type === 'text')?.text
      if (question === '你好') {
        yield { type: 'text-delta', index: 0, text: '你好！' }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      assert.equal(question, '请在知识库中找出登记表的插图')
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'route-to-aim',
        name: 'aim_knowledge_qa', arguments: '{}' } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    const result = request.messages.find(message => message.role === 'tool')
    const stage = result ? 'after-tool' : 'before-tool'
    if (!live && !interruptedSteps.has(stage)) {
      interruptedSteps.add(stage)
      yield { type: 'finish', reason: { kind: 'error', failure: {
        code: 'TRANSPORT', message: 'DeepSeek Messages transport failed',
      } } }
      return
    }
    if (!result) {
      if (forcePolicyRetry) {
        forcePolicyRetry = false
        yield { type: 'text-delta', index: 0, text: 'UNVERIFIED-PREMATURE-ANSWER' }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      if (decision === 'rejected') assert.ok(request.messages.some(m =>
        m.role === 'assistant' && m.content.some(b => b.text?.includes('已核对'))))
      yield { type: 'reasoning-delta', index: 1, text: 'Fixture progress' }
      assert.deepEqual(request.tools.map(item => item.name), [tool])
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'call-1', name: tool,
        arguments: live ? '{}' : '{"query":"needle"}' } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    assert.ok(result.content.some(block => block.type === 'text' && block.text.length > 0))
    yield { type: 'text-delta', index: 0, text: '## 测试结果\n\n' }
    await new Promise(resolve => setTimeout(resolve, 25))
    yield { type: 'text-delta', index: 0, text: '工具返回了测试结果。' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

function mockApi() {
  return createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString())
    const endpoint = req.url.split('/').at(-1)
    observed.push({ endpoint, body })
    if (endpoint === 'image') {
      assert.equal(body.url, imageUrl)
      assert.equal(body.ticket, 'test-ticket')
      res.writeHead(200, { 'content-type': 'image/png' }).end(png)
      return
    }
    const payload = endpoint === 'plan' ? {
      turn_token: 't', system_prompt: 'Use evidence.', initial_tool_choice: 'required', max_turns: 2,
      sources: [], tools: [{ name: tool, description: 'Look up the source', parameters: { type: 'object' }, requires_approval: true }],
    } : endpoint === 'execute' ? { content: 'fixture evidence', citations: [], images: { [imageUrl]: 'test-ticket' } } : {
      output: body.output + (decision === 'rejected' ? '' : '\n\n![登记样例](' + imageUrl + ')') + '（已核对）',
      citations: decision === 'rejected' ? [] : [{
        n: 14, kind: 'internal', heading: '手册', source_name: '档案库', chunk_id: 'c', source_id: 's',
        event_refs: [{ title: '验收记录', content: '登记表应记录验收日期。' }],
        snippet: '节选', original_text: '完整段落：提交登记表并记录日期。' }],
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(payload))
  })
}

export function apply(ctx) {
  ctx.llm.registerAdapter(['aim-qa-smoke'], new Adapter())
  ctx.effect(() => ctx.appReady.onReady(() => { void smoke(ctx) }))
}

async function smoke(ctx) {
  const server = live ? undefined : mockApi()
  const timeout = setTimeout(() => ctx.appExit(1), 60000)
  let report
  try {
    if (server) {
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
      process.env.AIM_QA_BASE_URL = 'http://127.0.0.1:' + server.address().port
      process.env.AIM_QA_TOKEN = 'fixture'
    }
    const { agent } = await ctx.agents.create({ sessionId: 'qa-smoke-' + Date.now(),
      agentOptions: { provider: 'aim-qa-smoke', model: 'fixture' }, meta: { cwd: process.cwd() } })
    const invoke = async command => (await ctx.commands.execute(agent, command, [], new AbortController().signal))?.result
    assert.match((await invoke('/aim --help')).text, /本机/)
    const deltas = []
    const errors = []
    ctx.on('agent/error', e => errors.push(String(e.error)))
    ctx.on('agent/assistant-stream', ({ frame }) => {
      if (frame.type === 'chunk' && frame.chunk.type === 'text-delta') {
        deltas.push({ text: frame.chunk.text, finalized: observed.some(x => x.endpoint === 'finalize') })
      }
    })
    if (server) ctx.on('approval/request', async (req, next) =>
      req.agent === agent && req.toolName === 'aim_' + tool ? decision : next(), { prepend: true })
    const answer = await invoke(live ? '/aim 现在几点？' : '/aim --source first 查材料')
    assert.equal(answer?.kind, 'success', answer?.text)
    assert.equal(answer.text, undefined)
    await agent.whenIdle()
    assert.deepEqual(errors, [])
    if (server) {
      assert.deepEqual(observed.map(item => item.endpoint), ['plan', 'execute', 'finalize', 'image'])
      assert.equal(observed[1].body.approved, true)
      assert.deepEqual(observed[0].body.source_ids, ['first'])
    }
    const log = agent.session.snapshotEvents()
    if (server) {
      const retries = log.filter(e => e.type === 'llm/retry').map(e => [e.data.step, e.data.failure.code])
      assert.deepEqual(retries, [[1, 'TRANSPORT'], [2, 'TRANSPORT']])
      const refs = log.filter(e => e.type === 'dsh-aim-qa/citations')
      assert.equal(refs.length, 1)
      assert.equal(refs[0].data.turn, 1)
      assert.equal(refs[0].data.citations[0].n, 14)
    }
    const messages = log.filter(e => e.type === 'assistant/message').map(e => e.data.message)
    assert.ok(messages[0]?.content.some(b => b.type === 'reasoning' && b.text === 'Fixture progress'))
    assert.ok(log.some(e => e.type === 'tool/call' && e.data.name === 'aim_' + tool))
    assert.ok(log.some(e => e.type === 'tool/result' && !e.data.message.isError))
    const content = messages.at(-1).content
    if (server) {
      assert.deepEqual(content.map(block => block.type), ['text', 'image', 'text'])
      assert.equal(content[0].text.trimEnd(), '## 测试结果\n\n工具返回了测试结果。')
      assert.equal(content[2].text, '（已核对）')
      const stored = await ctx.attachments.readImage(content[1].attachment)
      assert.equal(stored.ref.mediaType, 'image/png')
      assert.ok(stored.data.length > 0)
    } else {
      assert.equal(content.at(-1).text, '## 测试结果\n\n工具返回了测试结果。')
    }
    assert.ok(deltas.filter(d => !d.finalized).length >= 2)
    assert.ok(deltas.every(d => !d.text.includes('UNVERIFIED')))
    assert.ok(log.some(e => e.type === 'dsh-aim-qa/answered'))
    if (server) {
      decision = 'rejected'
      assert.equal((await invoke('/aim 继续查材料')).kind, 'success')
      await agent.whenIdle()
      assert.deepEqual(errors, [])
      assert.deepEqual(observed.map(item => item.endpoint), ['plan', 'execute', 'finalize', 'image', 'plan', 'finalize'])
      assert.ok(agent.session.snapshotEvents().some(e => e.type === 'tool/result' && e.data.message.isError))
      decision = 'allowed-once'
      const { agent: plain } = await ctx.agents.create({ sessionId: 'qa-plain-' + Date.now(),
        agentOptions: { provider: 'aim-qa-smoke', model: 'fixture' }, meta: { cwd: process.cwd() } })
      ctx.on('approval/request', (req, next) => req.agent === plain && req.toolName === 'aim_' + tool ? decision : next(),
        { prepend: true })
      const send = async value => {
        plain.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: value }] }))
        await plain.whenIdle()
      }
      const before = observed.length
      await send('你好')
      assert.equal(observed.length, before)
      await send('请在知识库中找出登记表的插图')
      assert.deepEqual(errors, [])
      assert.deepEqual(observed.slice(before).map(item => item.endpoint), ['plan', 'execute', 'finalize', 'image'])
      assert.equal(observed[before].body.query, '请在知识库中找出登记表的插图')
      assert.equal(observed[before].body.web_enabled, false)
      const natural = plain.session.snapshotEvents()
      assert.equal(natural.filter(e => e.type === 'turn/start').length, 2)
      assert.ok(natural.some(e => e.type === 'tool/call' && e.data.name === 'aim_knowledge_qa'))
      assert.ok(natural.some(e => e.type === 'dsh-aim-qa/citations'))
      assert.ok(natural.some(e => e.type === 'assistant/message' && e.data.message.content.some(b => b.type === 'image')))
    }
    report = { ok: true, host: '0.2.2-rc.5', backend: live ? 'live' : 'fixture', tool,
      nativeToolResult: true, reasoningBlock: true, earlyTextChunks: deltas.filter(d => !d.finalized).length,
      transportRecoveryTested: !live, approvalTested: !live, nativeImageReadBack: !live, naturalQuestionTested: !live }
  } catch (error) {
    report = { ok: false, error: error.message }
  } finally {
    clearTimeout(timeout)
    server?.closeAllConnections()
    server?.close()
    writeFileSync(process.env.AIM_QA_CHECK_REPORT, JSON.stringify(report))
    ctx.appExit(report.ok ? 0 : 1)
  }
}
