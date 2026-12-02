import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { AimClient } from '../src/client.js'

const user = { id: 'u1', name: '测试读者', email: '' }
const json = (value, status = 200) => Response.json(value, { status })
const frame = (type, sequence, payload = {}) => 'event: ' + type + '\r\ndata: ' +
  JSON.stringify({ version: 1, run_id: 'r1', sequence, type, turn: 1, payload }) + '\r\n\r\n'

test('local and password logins match the web contract and concurrent callers share the verified identity', async () => {
  for (const mode of ['local', 'password']) {
    const seen = []
    const client = new AimClient({ name: user.name, email: 'reader@example.invalid', password: 'demo-only' },
      async (url, options) => {
        const path = new URL(url).pathname
        seen.push(path)
        assert.equal(options.redirect, 'error')
        if (path.endsWith('/status')) return json({ mode })
        if (path.endsWith('/login')) {
          assert.deepEqual(JSON.parse(options.body), mode === 'local' ? { name: user.name } :
            { email: 'reader@example.invalid', password: 'demo-only' })
          return json({ access_token: 'test-session' })
        }
        assert.equal(options.headers.Authorization, 'Bearer test-session')
        if (path.endsWith('/me')) return json(user)
        return json({ id: 'a1' })
      })
    assert.deepEqual(await Promise.all([client.identity(), client.identity()]), [user, user])
    assert.deepEqual(await client.agent(), { id: 'a1' })
    assert.equal(seen.join(' '), '/api/v1/auth/status /api/v1/auth/login /api/v1/auth/me /api/v1/agents/default')
    assert.doesNotMatch(JSON.stringify(client), /demo-only|test-session/u)
  }
})

test('missing identity stops at status; no account is accidentally registered', async () => {
  const client = new AimClient({}, async url => {
    assert.ok(url.endsWith('/auth/status'))
    return json({ mode: 'local' })
  })
  await assert.rejects(client.identity(), /登录姓名/u)
})

test('one cancelled caller does not abort a shared login for another session', async () => {
  let ready
  const wait = new Promise(resolve => { ready = resolve })
  const client = new AimClient({ token: 'test-token' }, async () => {
    await wait
    return json(user)
  })
  const controller = new AbortController()
  const first = client.identity(controller.signal)
  const second = client.identity()
  controller.abort()
  await assert.rejects(first, { name: 'AbortError' })
  ready()
  assert.deepEqual(await second, user)
})

test('expired login is renewed once for the same user before retrying the denied request', async () => {
  let login = 0
  let agentRequests = 0
  const client = new AimClient({ name: user.name }, async (url, options) => {
    if (url.endsWith('/status')) return json({ mode: 'local' })
    if (url.endsWith('/login')) return json({ access_token: 'demo-' + ++login })
    if (url.endsWith('/me')) return json(user)
    agentRequests++
    return options.headers.Authorization === 'Bearer demo-1' ? json({}, 401) : json({ id: 'a1' })
  })
  assert.deepEqual(await client.agent(), { id: 'a1' })
  assert.equal(agentRequests, 2)
  assert.equal(login, 2)
})

test('POST ask consumes fragmented UTF-8 and CRLF, tool events and the canonical citations over HTTP', async t => {
  const body = { query: '图书馆的开放时间？', source_ids: ['s1'], web_enabled: false }
  const frames = [frame('run.started', 1), frame('tool.started', 2, { name: 'search' }),
    frame('message.delta', 3, { role: 'assistant', delta: '周一至周五' }),
    frame('run.completed', 4, { output: '周一至周五。[1]', citations: [{ n: 1 }] })]
  let posts = 0
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer demo-token')
    if (req.url === '/api/v1/auth/me') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(user))
      return
    }
    assert.equal(req.url, '/api/v1/agents/a1/threads/t1/ask')
    assert.equal(req.method, 'POST')
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    assert.deepEqual(JSON.parse(Buffer.concat(chunks)), body)
    posts++
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
    const bytes = Buffer.from(': ping\r\n\r\n' + frames.join(''))
    const split = bytes.indexOf(Buffer.from('周')) + 1
    res.write(bytes.subarray(0, split))
    setImmediate(() => res.end(bytes.subarray(split)))
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }))
  const client = new AimClient({ token: 'demo-token', baseUrl: 'http://127.0.0.1:' + server.address().port })
  const events = await Array.fromAsync(client.ask('a1', 't1', body))
  assert.deepEqual(events.map(e => e.type), ['run.started', 'tool.started', 'message.delta', 'run.completed'])
  assert.equal(events[2].payload.delta, '周一至周五')
  assert.deepEqual(events[3].payload.citations, [{ n: 1 }])
  assert.equal(posts, 1)
})

test('partial, malformed and post-terminal streams remain errors and never replay the question', async () => {
  for (const [wire, error] of [
    [frame('message.delta', 1), /尚未收到结束/u], ['data: {}\n\n', /格式或版本/u],
    [frame('run.cancelled', 1) + frame('run.completed', 2), /额外事件/u],
  ]) {
    let posts = 0
    const client = new AimClient({ token: 'test-token' }, async url => {
      if (url.endsWith('/me')) return json(user)
      posts++
      return new Response(wire, { headers: { 'Content-Type': 'text/event-stream' } })
    })
    await assert.rejects(Array.fromAsync(client.ask('a', 't', { query: '你好' })), error)
    assert.equal(posts, 1)
  }
})

test('published document images and citation chunks use authorised AIM routes and retain the publication', async () => {
  const paths = []
  const client = new AimClient({ token: 'test-token', baseUrl: 'https://kb.example.invalid/aim/' }, async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer test-token')
    assert.equal(options.redirect, 'error')
    paths.push(url)
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/chunks/c1')) return json({ content: '测试原文' })
    return new Response(Uint8Array.of(1, 2), { headers: { 'Content-Type': 'image/png' } })
  })
  const route = '/api/v1/sources/s1/assets/guide.assets/images/a.png?publication=p1'
  assert.deepEqual(Array.from((await client.image(route)).bytes), [1, 2])
  assert.ok(paths.includes('https://kb.example.invalid/aim' + route))
  assert.equal((await client.chunk('s1', 'c1')).content, '测试原文')
  for (const invalid of ['https://untrusted.invalid' + route, '/outside', route.replace('a.png', '%2froot.png'),
    route.replace('publication=', 'other=')]) {
    await assert.rejects(client.image(invalid))
  }
  assert.equal(paths.length, 3)
})

test('thread creation, history and review operations use ordinary agent endpoints', async () => {
  const seen = []
  const client = new AimClient({ token: 'demo' }, async (url, opt) => {
    if (url.endsWith('/me')) return json(user)
    seen.push([new URL(url).pathname.replace('/api/v1/agents/a/threads', ''), opt.method,
      opt.body === undefined ? null : JSON.parse(opt.body)])
    return json({ ok: true })
  })
  await client.createThread('a', '图书馆')
  await client.messages('a', 't')
  await client.decide('a', 't', 'r', 'c', true)
  await client.decide('a', 't', 'r', 'c', false, '已拒绝')
  await client.cancel('a', 't', 'r')
  assert.deepEqual(seen, [
    ['', 'POST', { title: '图书馆' }], ['/t/messages', 'GET', null],
    ['/t/runs/r/tool-calls/c/approve', 'POST', null],
    ['/t/runs/r/tool-calls/c/reject', 'POST', { reason: '已拒绝' }],
    ['/t/runs/r/cancel', 'POST', null],
  ])
})
