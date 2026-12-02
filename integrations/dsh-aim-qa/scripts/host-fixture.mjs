// Isolated DSH profile only. The HTTP fixture implements stock AIM routes. Its
// LLM adapter routes natural questions and must never generate an AIM answer.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { DeepSeekAdapter, resolveAdapterOptions } from '@deepseek-ai/dsh-llm-deepseek'

export const name = 'aim-qa-smoke'
export const inject = ['agents', 'llm', 'commands', 'appReady', 'appExit', 'attachments', 'sessions', 'sessionPersistence', 'connection', 'webServer']

const natural = '请在知识库中查找登记表图片'
const followup = '这张登记表可以打印吗？'
const picture = 'manual.assets/images/form.png?publication=p1'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64')
const figureDir = '/sources/records/assets/manual.assets/images/'
const siblingImages = new Map([
  ['appendix.png?publication=p1', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEklEQVR4AQEHAPj/AAqWHgqWHgURAX29TUIIAAAAAElFTkSuQmCC', 'base64')],
  ['index.png?publication=p1', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAIAAACUgoPjAAAADUlEQVR4nGMQ0fgFQQAPggOjQqONnQAAAABJRU5ErkJggg==', 'base64')],
])
const selection = { provider: name, model: 'fixture' }
const citations = [{ n: 1, kind: 'internal', source_id: 'records', chunk_id: 'form',
  source_name: '登记手册', heading: '表单示例', snippet: '填写登记日期',
  event_refs: [{ title: '登记示例', content: '手册附有样表。' }] }]

class RoutingAdapter extends LlmAdapter {
  questions = []
  constructor(attachments) {
    super()
    this.deepseek = new DeepSeekAdapter({
      options: () => resolveAdapterOptions({ baseURL: 'http://127.0.0.1:' + process.env.AIM_QA_CHECK_PORT }),
      resolveAuth: async () => ({ headers: {} }), resolveUserId: () => 'fixture', resolveAttachments: () => attachments,
      prepareExtensions: async () => ({ fields: {}, accept: async () => {} }),
    })
  }
  async resolveModel(provider, model) { return { provider, id: model, name: model, inputModalities: ['text', 'image'] } }
  async *stream(request) {
    const question = request.messages.findLast(m => m.role === 'user' && m.source.kind === 'user')
      ?.content.find(b => b.type === 'text')?.text
    this.questions.push(question)
    assert.ok(request.tools.some(t => t.name === 'aim_knowledge_qa'), 'natural routing tool must be admitted')
    if (question === followup) {
      yield* this.deepseek.stream({ ...request, model: 'deepseek-flash' })
      return
    }
    if (question === '你好') {
      yield { type: 'text-delta', index: 0, text: '你好！' }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    assert.equal(question, natural, 'forced /aim must not call the host model')
    yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'route-to-aim',
      name: 'aim_knowledge_qa', arguments: '{}' } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  }
}

function fixtureApi() {
  const asks = []
  const actions = []
  const requests = []
  const errors = []
  let threads = 0
  const firstDelta = Promise.withResolvers()
  const cancelDelta = Promise.withResolvers()
  const approved = Promise.withResolvers()
  const cancelled = Promise.withResolvers()
  async function handle(req, res) {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString()
    const body = raw ? JSON.parse(raw) : null
    const path = req.url.replace(/^\/api\/v1/u, '')
    const json = (value, code = 200) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    requests.push(path)
    if (path === '/v1/messages') {
      const prior = body.messages.find(m => m.role === 'assistant' &&
        m.content.some(b => b.type === 'text' && b.text.includes('登记样例')))
      assert.ok(prior, 'earlier AIM answer must reach the actual DeepSeek serializer')
      assert.ok(!body.messages.some(m => m.role === 'assistant' && m.content.some(b => b.type === 'image')))
      const events = [
        { type: 'message_start', message: { id: 'followup', model: 'deepseek-flash', usage: { input_tokens: 12, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '可以打印。' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } },
        { type: 'message_stop' },
      ]
      return res.writeHead(200, { 'content-type': 'text/event-stream' })
        .end(events.map(e => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join(''))
    }
    if (path === '/auth/status') return json({ mode: 'local' })
    if (path === '/auth/login') {
      assert.equal(body.name, 'Fixture')
      return json({ access_token: 'fixture-access' })
    }
    assert.equal(req.headers.authorization, 'Bearer fixture-access')
    if (path === '/auth/me') return json({ id: 'user', name: 'Fixture' })
    if (['/agents/default', '/agents/fixture-agent'].includes(path)) return json({ id: 'fixture-agent', name: '测试助手' })
    if (path === '/agents/fixture-agent/threads' && req.method === 'POST') return json({ id: 'thread-' + ++threads }, 201)
    if (path === '/sources/records/chunks/form') return json({
      content: '完整原文：登记表上须填写日期。\n![样表](/api/v1/sources/records/assets/' + picture + ')',
    })
    if (path === '/sources/records/assets/' + picture) return res.writeHead(200, { 'content-type': 'image/png' }).end(png)
    if (path.startsWith(figureDir) && siblingImages.has(path.slice(figureDir.length))) {
      return res.writeHead(200, { 'content-type': 'image/png' }).end(siblingImages.get(path.slice(figureDir.length)))
    }
    if (path.endsWith('/approve') || path.endsWith('/reject')) {
      actions.push(path)
      approved.resolve()
      return json({ ok: true })
    }
    if (path.endsWith('/cancel')) {
      actions.push(path)
      cancelled.resolve()
      return json({ ok: true })
    }
    const ask = /^\/agents\/fixture-agent\/threads\/(thread-\d+)\/ask$/u.exec(path)
    assert.ok(ask, 'Unexpected AIM API request: ' + path)
    const runId = 'run-' + (asks.length + 1)
    asks.push({ thread: ask[1], body })
    let sequence = 0
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (type, payload, turn = 1) => {
      const data = { version: 1, type, sequence: ++sequence, turn, run_id: runId, timestamp: new Date().toISOString(), payload }
      res.write('event: ' + type + '\ndata: ' + JSON.stringify(data) + '\n\n')
    }
    send('run.started', { sources: [{ id: 'records', name: '登记手册' }], citations: [] })
    send('turn.started', {})
    if (body.query === '检查失败') {
      send('message.delta', { role: 'assistant', delta: '已收到一部分' })
      send('run.failed', { partial_output: '已收到一部分', error: { code: 'stream_error', message: 'fixture interrupted' } })
      return res.end()
    }
    if (body.query === '检查取消') {
      send('message.delta', { role: 'assistant', delta: '等待取消' })
      await cancelled.promise
      return res.end()
    }
    const tool = { name: 'search', tool_call_id: 'lookup', label: '检索手册', arguments: { query: '登记表' } }
    send('message.completed', { message: { role: 'assistant' }, has_tool_calls: true, duration_ms: 12 })
    if (body.web_enabled) {
      send('tool.approval_required', { ...tool, risk: 'write' })
      await approved.promise
    }
    send('tool.started', tool)
    send('tool.progress', { ...tool, message: '找到表单' })
    send('tool.completed', { ...tool, details: { count: 1 }, duration_ms: 18 })
    send('turn.started', {}, 2)
    send('message.delta', { role: 'assistant', delta: '登记样例草稿' }, 2)
    await firstDelta.promise
    send('message.delta', { role: 'assistant', delta: ' [8]' }, 2)
    send('message.completed', { message: { role: 'assistant' }, has_tool_calls: false, duration_ms: 35 }, 2)
    const link = body.query === natural
      ? [
        '- 主表：[form.png](https://example.invalid)（知识库返回的相对资源路径为 `.../form.png`，需在原文文档中打开查看）',
        '  实际地址见知识库资源：\n  `/api/v1/sources/records/assets/' + picture + '` [1]',
        '- 登记附表：同目录 `appendix.png` [2]\n- 表单索引：同目录 `index.png` [16]',
      ].join('\n\n')
      : '[样表](' + picture + ')'
    const sources = body.query === natural
      ? [...citations, ...[2, 16].map(n => ({ n, kind: 'internal', source_id: 'records', snippet: '登记说明。' }))]
      : citations
    send('run.completed', { output: '登记样例 [1]\n\n' + link + '\n\n见上图。', citations: sources }, 2)
    res.end()
  }
  const server = createServer((req, res) => handle(req, res).catch(error => {
    errors.push(error.message)
    if (!res.headersSent) res.writeHead(500)
    res.end()
  }))
  return { server, firstDelta, cancelDelta, cancelled, asks, requests, actions, errors }
}

export function apply(ctx) {
  const router = new RoutingAdapter(ctx.attachments)
  ctx.llm.registerAdapter([name], router)
  // Exercise an actual 0.3.1-shaped turn with the same stream, provenance and attachments.
  ctx.on('llm/stream', (request, next) => {
    if (request.sessionId !== 'fixture-legacy') return next()
    return (async function* () {
      for await (const chunk of next()) {
        if (chunk.type === 'block-end' && chunk.block.type === 'image') {
          const { offloaded, ...legacy } = chunk.block
          yield { ...chunk, block: legacy }
        } else yield chunk
      }
    })()
  }, { prepend: true })
  ctx.effect(() => ctx.appReady.onReady(() => {
    if (process.env.AIM_QA_CHECK_REOPEN === '1') void readPersistedSession(ctx)
    else void smoke(ctx, router)
  }))
}

async function turnMetadata(ctx, sessionId, turn) {
  const url = new URL('http://fixture/api/dsh-aim-qa/metadata')
  url.searchParams.set('sessionId', sessionId)
  url.searchParams.set('turn', String(turn))
  const channel = ctx.connection.createSharedFetchHandler('/api')
  const response = await channel.fetch(new Request(url), ctx.connection.browserPeer)
  assert.equal(response.status, 200, 'authenticated metadata route')
  return response.json()
}

async function readPersistedSession(ctx) {
  let result
  try {
    const handle = await ctx.sessionPersistence.open('fixture-command', 'read')
    try {
      const { events } = await handle.read()
      assert.ok(!events.some(event => event.type.includes('dsh-aim-qa/')))
      assert.ok(events.some(event => event.type === 'assistant/message' &&
        event.data.message.content.some(block => block.type === 'image' && block.offloaded === true)))
      const { activities, citations } = await turnMetadata(ctx, 'fixture-command', 1)
      assert.match(citations[0].original_text, /登记表上须填写日期/u)
      assert.ok(activities.some(row => row.kind === 'tool' && row.status === 'done'))
      result = { ok: true, freshHostColdRead: true, metadataRestored: true, customEventsInNativeLog: 0 }
    } finally { await handle.close() }
  } catch (error) {
    result = { ok: false, stage: 'cold read in a fresh host process', error: error.stack || error.message }
  }
  writeFileSync(process.env.AIM_QA_CHECK_REPORT, JSON.stringify(result))
  ctx.appExit(result.ok ? 0 : 1)
}

async function smoke(ctx, router) {
  const fixture = fixtureApi()
  const report = process.env.AIM_QA_CHECK_REPORT
  let stage = 'listen'
  const timeout = setTimeout(() => {
    writeFileSync(report, JSON.stringify({ ok: false, error: 'Timed out at ' + stage, requests: fixture.requests, fixtureErrors: fixture.errors }))
    ctx.appExit(1)
  }, 55000)
  let result
  try {
    await new Promise((resolve, reject) => {
      fixture.server.once('error', reject)
      fixture.server.listen(Number(process.env.AIM_QA_CHECK_PORT), '127.0.0.1', resolve)
    })
    const newAgent = async id => (await ctx.agents.create({ sessionId: 'fixture-' + id,
      agentOptions: selection, meta: { cwd: process.cwd() } })).agent
    const invoke = async (agent, command) => (await ctx.commands.execute(agent, command, [], new AbortController().signal))?.result
    const send = async (agent, question) => {
      agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: question }] }))
      await agent.whenIdle()
    }
    const ask = async (agent, command) => {
      const result = await invoke(agent, command)
      assert.equal(result?.kind, 'success', result?.text)
      assert.equal(result.text, undefined, 'successful command should be silent')
      await agent.whenIdle()
    }
    const errors = []
    ctx.on('agent/error', e => { errors.push(String(e.error)) })
    ctx.on('agent/assistant-stream', ({ frame }) => {
      if (frame.type !== 'chunk' || frame.chunk.type !== 'text-delta') return
      if (frame.chunk.text === '登记样例草稿') fixture.firstDelta.resolve()
      if (frame.chunk.text === '等待取消') fixture.cancelDelta.resolve()
    })
    stage = 'first command in a blank session'
    const blank = await newAgent('status')
    const connected = await invoke(blank, '/aim --status')
    assert.deepEqual(connected, { kind: 'success', text: 'AIM 已连接 · Fixture · 测试助手' })
    const blankEvents = blank.session.snapshotEvents()
    const started = blankEvents.find(event => event.type === 'command/run')
    const ended = blankEvents.find(event => event.type === 'command/done')
    assert.equal(started.data.name, 'aim')
    assert.equal(started.data.args.trim(), '--status')
    assert.equal(ended.data.commandId, started.data.commandId)
    assert.equal(ended.data.text, connected.text)
    assert.ok(!blankEvents.some(event => event.type === 'turn/start' || event.type === 'assistant/message'))
    assert.deepEqual(router.questions, [])
    assert.equal(fixture.asks.length, 0)
    const agent = await newAgent('command')
    ctx.on('approval/request', (req, next) => req.agent === agent ? 'allowed-once' : next(), { prepend: true })
    stage = 'slash /aim'
    await ask(agent, '/aim --source records 查登记手册')
    const log = agent.session.snapshotEvents()
    assert.deepEqual(errors, [])
    assert.equal(log.filter(e => e.type === 'assistant/message').length, 1)
    assert.deepEqual(router.questions, [])
    const content = log.find(e => e.type === 'assistant/message').data.message.content
    assert.deepEqual(content.map(b => b.type), ['text', 'image', 'text'])
    assert.equal(content[0].text.trim(), '登记样例 [1]')
    assert.match(content[2].text, /样表[\s\S]*见上图。/u)
    const image = await ctx.attachments.readImage(content[1].attachment)
    assert.equal(content[1].offloaded, true)
    assert.equal(image.ref.mediaType, 'image/png')
    assert.deepEqual(Buffer.from(image.data).subarray(0, 8), png.subarray(0, 8))
    assert.equal(image.ref.width, 1)
    assert.equal(image.ref.height, 1)
    assert.ok(!log.some(e => e.type.includes('dsh-aim-qa/')))
    const { citations: rows, activities: activity } = await turnMetadata(ctx, agent.session.id, 1)
    assert.equal(rows?.[0].n, 1)
    assert.match(rows[0].original_text, /登记表上须填写日期/u)
    assert.ok(activity.some(a => a.kind === 'model' && a.ms === 12))
    assert.ok(activity.some(a => a.name === 'search' && a.status === 'done'))
    const anonymous = await fetch(ctx.webServer.getOrigin() + '/api/dsh-aim-qa/metadata?sessionId=fixture-command&turn=1')
    assert.equal(anonymous.status, 401)
    await anonymous.body?.cancel()
    const guest = ctx.connection.createPeer({ principal: { kind: 'guest' } })
    try {
      const blocked = await ctx.connection.createSharedFetchHandler('/api').fetch(
        new Request('http://fixture/api/dsh-aim-qa/metadata?sessionId=fixture-command&turn=1'), guest)
      assert.equal(blocked.status, 403)
    } finally { await guest.dispose() }
    assert.deepEqual(fixture.asks[0].body.source_ids, ['records'])
    assert.equal(fixture.asks[0].body.web_enabled, false)
    stage = 'follow-up and approval'
    await ask(agent, '/aim --web 继续检查')
    assert.equal(fixture.asks[1].thread, fixture.asks[0].thread)
    assert.ok(fixture.actions[0].endsWith('/tool-calls/lookup/approve'))
    stage = 'natural routing'
    const plain = await newAgent('plain')
    await send(plain, '你好')
    assert.equal(fixture.asks.length, 2)
    await send(plain, natural)
    assert.deepEqual(router.questions, ['你好', natural])
    assert.notEqual(fixture.asks[2].thread, fixture.asks[0].thread)
    const timeline = plain.session.snapshotEvents()
    assert.equal(timeline.filter(e => e.type === 'turn/start').length, 2)
    assert.ok(timeline.some(e => e.type === 'tool/call' && e.data.name === 'aim_knowledge_qa'))
    const illustrated = timeline.filter(e => e.type === 'assistant/message' && e.data.message.content.some(b => b.type === 'image'))
    assert.equal(illustrated.length, 1)
    const parts = illustrated[0].data.message.content
    assert.deepEqual(parts.filter(b => b.type === 'image').map(b => b.attachment.width), [1, 2, 3],
      'each distinct figure appears once in list order')
    const prose = parts.filter(b => b.type === 'text').map(b => b.text).join('')
    assert.doesNotMatch(prose, /\/api\/v1\/sources\/|example\.invalid/u)
    assert.match(prose, /\[2\][\s\S]*\[16\]/u)
    stage = 'natural follow-up after an illustrated answer through DeepSeek Messages'
    await send(plain, followup)
    assert.equal(plain.session.snapshotEvents().findLast(e => e.type === 'turn/end').data.reason.kind, 'completed',
      JSON.stringify(plain.session.snapshotEvents().findLast(e => e.type === 'turn/end').data.reason))
    assert.ok(plain.session.snapshotEvents().findLast(e => e.type === 'assistant/message')
      .data.message.content.some(b => b.text === '可以打印。'))
    assert.equal(fixture.requests.filter(path => path === '/v1/messages').length, 1)
    assert.deepEqual(errors, [])
    stage = '0.3.1 image followed by a natural question'
    const legacy = await newAgent('legacy')
    await ask(legacy, '/aim --source records 检查旧图')
    const previous = legacy.session.snapshotEvents().find(e => e.type === 'assistant/message')
    assert.ok(previous.data.message.content.some(b => b.type === 'image' && !b.offloaded))
    await send(legacy, followup)
    assert.equal(legacy.session.snapshotEvents().findLast(e => e.type === 'turn/end').data.reason.kind, 'completed',
      JSON.stringify(legacy.session.snapshotEvents().findLast(e => e.type === 'turn/end').data.reason))
    assert.ok(legacy.session.snapshotEvents().findLast(e => e.type === 'assistant/message')
      .data.message.content.some(b => b.text === '可以打印。'))
    assert.equal(fixture.requests.filter(path => path === '/v1/messages').length, 2)
    assert.deepEqual(errors, [])
    stage = 'partial failure'
    await ask(agent, '/aim 检查失败')
    const failed = agent.session.snapshotEvents()
    assert.ok(failed.some(e => e.type === 'assistant/message' && e.data.message.content.some(b => b.text === '已收到一部分')))
    const ending = failed.findLast(e => e.type === 'turn/end').data.reason
    assert.equal(ending.kind, 'error')
    assert.match(ending.error.message, /fixture interrupted/u)
    stage = 'cancel running stream'
    assert.equal((await invoke(agent, '/aim 检查取消')).kind, 'success')
    await fixture.cancelDelta.promise
    assert.equal((await invoke(agent, '/aim --cancel')).kind, 'success')
    await agent.whenIdle()
    await fixture.cancelled.promise
    assert.equal(agent.session.snapshotEvents().findLast(e => e.type === 'turn/end').data.reason.kind, 'aborted')
    assert.deepEqual(fixture.errors, [])
    await ctx.sessions.flush(agent.session)
    result = { ok: true, host: '0.2.2-rc.5', backend: 'stock HTTP fixture', asked: fixture.asks.length,
      streamedBeforeCompletion: true, canonicalAnswer: true, originalCitation: true, nativeImageReadBack: true, siblingImages: 2,
      blankSessionStatus: true, approval: true, naturalQuestion: true, deepSeekFollowup: true, legacyFollowup: true,
      threadReuseAndIsolation: true, partialFailure: true, cancellation: true }
  } catch (error) {
    result = { ok: false, stage, error: error.stack || error.message, requests: fixture.requests, fixtureErrors: fixture.errors }
  } finally {
    clearTimeout(timeout)
    fixture.server.closeAllConnections()
    fixture.server.close()
    writeFileSync(report, JSON.stringify(result))
    ctx.appExit(result.ok ? 0 : 1)
  }
}
