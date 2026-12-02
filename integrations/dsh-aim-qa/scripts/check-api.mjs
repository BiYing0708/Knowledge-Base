// Run from a source checkout with the API dev environment installed:
// node --test integrations/dsh-aim-qa/scripts/check-api.mjs
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { AimClient } from '../src/client.js'

const apiDir = fileURLToPath(new URL('../../../apps/api/', import.meta.url))
const python = process.env.AIM_TEST_PYTHON || join(apiDir, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')

// Only model inference is substituted. The FastAPI app, routes, login, SQLite
// persistence, agent loop and get_time tool all run from the current checkout.
function modelFixture(requests) {
  return createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    requests.push(body)
    if (req.url === '/v1/embeddings') {
      const items = Array.isArray(body.input) ? body.input : [body.input]
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ object: 'list', model: 'fixture-embedding', usage: { prompt_tokens: 1, total_tokens: 1 },
        data: items.map((_, index) => ({ index, object: 'embedding', embedding: [1, 0] })) }))
      return
    }
    if (req.url !== '/v1/chat/completions' || body.stream !== true) {
      res.writeHead(400).end()
      return
    }
    const tool = body.tool_choice?.function?.name
    const id = 'chatcmpl-' + requests.length
    const write = (delta, finish_reason = null) => {
      const data = { id, object: 'chat.completion.chunk', created: 1, model: 'offline',
        choices: [{ index: 0, delta, finish_reason }] }
      res.write('data: ' + JSON.stringify(data) + '\n\n')
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    if (tool === 'get_time' || tool === 'search_context') {
      write({ role: 'assistant', tool_calls: [{ index: 0, id: 'call-' + requests.length,
        type: 'function', function: { name: tool, arguments: tool === 'get_time' ? '{"timezone":"UTC"}' : '{"query":"借阅流程"}' } }] })
      write({}, 'tool_calls')
    } else if (body.messages.at(-1)?.role === 'tool' && body.messages.at(-1).content.includes('借阅流程')) {
      write({ role: 'assistant', content: '请参阅借阅流程图 [1]。' }, 'stop')
    } else {
      write({ role: 'assistant', content: '计时测试' })
      write({ content: '已完成。' }, 'stop')
    }
    res.end('data: [DONE]\n\n')
  })
}

function runApi(directory, modelBase, mode) {
  // Do not inherit real model credentials, proxy settings or storage paths.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(?:SAG_|OPENAI_|AZURE_OPENAI_|PYTHON|HF_|HUGGINGFACE_|ANTHROPIC_|GEMINI_|DSH_|.*_PROXY$)/iu.test(key)))
  Object.assign(env, {
    PYTHONUTF8: '1', PYTHON_DOTENV_DISABLED: '1', HF_HUB_OFFLINE: '1',
    SAG_ENVIRONMENT: 'dev', SAG_DEBUG: 'false', SAG_AUTH_MODE: mode,
    SAG_SECRET_KEY: randomUUID(), SAG_DATABASE_URL: 'sqlite+aiosqlite:///./smoke.db',
    SAG_DATA_DIR: './engine', SAG_UPLOAD_DIR: './uploads', SAG_DSH_CONNECTION_FILE: join(directory, 'connection.json'),
    SAG_ENGINE_WARMUP_COUNT: '0', SAG_LLM_PROVIDER: 'openai', SAG_LLM_API_KEY: 'offline-fixture',
    SAG_LLM_BASE_URL: modelBase, SAG_LLM_MODEL: 'offline', SAG_LLM_MAX_RETRIES: '0',
    SAG_EMBEDDING_API_KEY: 'offline-fixture', SAG_EMBEDDING_BASE_URL: modelBase,
    SAG_EMBEDDING_MODEL: 'fixture-embedding', SAG_EMBEDDING_SCHEMA_DIMENSIONS: '2',
    SAG_EMBEDDING_REQUEST_DIMENSIONS: '2', SAG_SEARCH_STRATEGY: 'vector',
  })
  const proc = spawn(python, ['-m', 'uvicorn', 'sag_api.main:app', '--app-dir', apiDir,
    '--host', '127.0.0.1', '--port', '0'], { cwd: directory, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const closed = new Promise(resolve => proc.once('close', resolve))
  const ready = new Promise((resolve, reject) => {
    let log = ''
    const read = chunk => {
      log = (log + chunk.toString()).slice(-6000)
      const url = /Uvicorn running on (http:\/\/127\.0\.0\.1:\d+)/u.exec(log)?.[1]
      if (url) resolve(url)
    }
    proc.stdout.on('data', read)
    proc.stderr.on('data', read)
    proc.once('error', reject)
    proc.once('exit', code => reject(new Error('AIM test server exited ' + code + '\n' + log)))
    const timer = setTimeout(() => reject(new Error('AIM test server startup timeout\n' + log)), 60_000)
    timer.unref()
    proc.once('close', () => clearTimeout(timer))
  })
  return { ready, env, async stop() { proc.kill(); await closed } }
}

for (const mode of ['local', 'password']) {
  test('stock AIM ' + mode + ' login and two turns on a temporary database', { timeout: 100_000 }, async t => {
    const tmp = await realpath(tmpdir())
    const directory = await mkdtemp(join(tmp, 'dsh-aim-stock-'))
    const requests = []
    const mock = modelFixture(requests)
    mock.listen(0, '127.0.0.1')
    await once(mock, 'listening')
    const modelBase = 'http://127.0.0.1:' + mock.address().port + '/v1'
    const app = runApi(directory, modelBase, mode)
    t.after(async () => {
      await app.stop()
      const closed = once(mock, 'close')
      mock.close()
      mock.closeAllConnections()
      await closed
      const target = await realpath(directory)
      assert.equal(dirname(target), tmp)
      assert.ok(basename(target).startsWith('dsh-aim-stock-'))
      await rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
    })
    const baseUrl = await app.ready
    const credentials = { name: '测试读者', email: 'read@example.invalid', password: randomUUID() }
    if (mode === 'password') {
      const setup = await fetch(baseUrl + '/api/v1/auth/register', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials),
      })
      assert.equal(setup.status, 201, 'create credential for the disposable database')
    }
    const client = new AimClient({ baseUrl, ...credentials })
    assert.equal((await client.identity()).name, credentials.name)
    const agent = await client.agent()
    const thread = await client.createThread(agent.id, 'DSH 隔离验收')
    const ask = query => Array.fromAsync(client.ask(agent.id, thread.id, { query, web_enabled: false }, AbortSignal.timeout(20_000)))
    const events = await ask('今天几点？')
    const last = events.at(-1)
    assert.equal(last.type, 'run.completed', JSON.stringify(last.payload?.error))
    assert.equal(last.payload.output, '计时测试已完成。')
    assert.ok(events.find(e => e.type === 'tool.completed' && e.payload.name === 'get_time'))
    assert.ok(events.filter(e => e.type === 'message.delta').length >= 2)
    assert.deepEqual(last.payload.citations, [])
    assert.equal((await ask('重复上一个结果。')).at(-1).type, 'run.completed')
    assert.ok(requests.at(-1).messages.some(m => m.role === 'assistant' && m.content === last.payload.output))
    const history = await client.messages(agent.id, thread.id)
    assert.equal(history.items.filter(m => m.role === 'assistant' && m.status === 'ok').length, 2)
    assert.ok(history.items.some(m => m.steps?.some(s => s.kind === 'tool' && s.name === 'get_time')))
    if (mode === 'local') {
      const fixture = fileURLToPath(new URL('./seed-figure.py', import.meta.url))
      const result = await promisify(execFile)(python, [fixture], { cwd: directory, windowsHide: true,
        env: { ...app.env, AIM_TEST_DIRECTORY: directory, PYTHONPATH: apiDir }, timeout: 30_000 })
      const sample = JSON.parse(result.stdout.trim().split('\n').at(-1))
      const chunk = await client.chunk(sample.source, sample.chunk)
      assert.match(chunk.content, /借阅流程/u)
      const href = /!\[流程图\]\(([^)]+)\)/u.exec(chunk.content)?.[1]
      assert.ok(href?.endsWith('?publication=' + sample.publication))
      const image = await client.image(href)
      assert.equal(image.mediaType, 'image/png')
      assert.equal(image.bytes.toString('base64'), sample.png)
      assert.equal((await fetch(baseUrl + href)).status, 401)
      await assert.rejects(client.image(href.replace(sample.publication, 'missing')), { status: 404 })
      const grounded = await Array.fromAsync(client.ask(agent.id, thread.id, {
        query: '在手册中检索借阅流程图', source_ids: [sample.source], web_enabled: false,
      }, AbortSignal.timeout(30_000)))
      const groundedEnd = grounded.at(-1)
      assert.equal(groundedEnd.type, 'run.completed')
      assert.ok(groundedEnd.payload.citations.some(citation => citation.chunk_id === sample.chunk && citation.source_id === sample.source),
        JSON.stringify(grounded.filter(e => e.type === 'tool.failed' || e.type === 'tool.completed' || e.type === 'run.completed')))
      assert.ok(groundedEnd.payload.output.includes('[1]'))
    }
  })
}
