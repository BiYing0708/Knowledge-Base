// Loaded only by the isolated smoke-test profile. Model responses are deterministic.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { LlmAdapter } from '@deepseek-ai/dsh-llm'

export const name = 'aim-qa-smoke'
export const inject = ['agents', 'llm', 'commands', 'appReady', 'appExit']
const live = process.env.AIM_QA_CHECK_LIVE === '1'
const tool = live ? 'get_time' : 'source_lookup'
const observed = []

class Adapter extends LlmAdapter {
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream(request) {
    assert.equal(request.provider, 'aim-qa-smoke')
    const result = request.messages.find(message => message.role === 'tool')
    if (!result) {
      assert.deepEqual(request.tools.map(item => item.name), [tool])
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'call-1', name: tool,
        arguments: live ? '{}' : '{"query":"needle"}' } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    assert.ok(result.content.some(block => block.type === 'text' && block.text.length > 0))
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
    const payload = endpoint === 'plan' ? {
      turn_token: 't', system_prompt: 'Use evidence.', initial_tool_choice: 'required', max_turns: 2,
      sources: [], tools: [{ name: tool, description: 'Look up the source', parameters: { type: 'object' }, requires_approval: true }],
    } : endpoint === 'execute' ? { content: 'fixture evidence', citations: [] } : { output: body.output, citations: [] }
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
    assert.match((await invoke('/aim --help')).text, /AIM_QA_TOKEN/)
    let answer = await invoke(live ? '/aim 现在几点？' : '/aim --source first 查材料')
    if (server) {
      assert.match(answer.text, /等待批准 source_lookup/)
      const id = answer.text.match(/--approve (\S+)/)[1]
      assert.equal((await invoke('/aim --approve wrong-id')).kind, 'error')
      answer = await invoke('/aim --approve ' + id)
      assert.equal((await invoke('/aim --approve ' + id)).kind, 'error')
      assert.deepEqual(observed.map(item => item.endpoint), ['plan', 'execute', 'finalize'])
      assert.equal(observed[1].body.approved, true)
      assert.deepEqual(observed[0].body.source_ids, ['first'])
    }
    assert.equal(answer.kind, 'success', answer.text)
    assert.ok(answer.text.includes(tool + '（完成）'), answer.text)
    assert.ok(answer.text.includes('工具返回了测试结果。'), answer.text)
    report = { ok: true, host: '0.2.2-rc.5', backend: live ? 'live' : 'fixture', tool, approvalTested: !live }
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
