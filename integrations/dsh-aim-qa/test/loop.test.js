import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runQa } from '../src/loop.js'

const search = { name: 'search_context', description: 'Search', parameters: { type: 'object' }, requiresApproval: false }
const clock = { ...search, name: 'get_time' }
const remote = { ...search, name: 'mcp_example', requiresApproval: true }
const named = name => ({ type: 'function', function: { name } })
const answer = content => ({ content, toolCalls: [] })
const calls = (...items) => ({
  content: '', toolCalls: items.map(([id, name, args = {}]) => ({ id, name, arguments: args })),
})

function fixture(responses, policy = {}) {
  const requests = [], executions = [], finalized = [], closed = [], events = []
  const plan = {
    runId: 'test-turn', systemPrompt: '本轮根据证据回答', maxTurns: 3,
    initialToolChoice: named(search.name), tools: [search, clock],
    ...policy,
  }
  const options = {
    query: '哪些材料有例外？',
    client: {
      prepare: async () => plan,
      async execute(input) {
        executions.push(input)
        return { content: `[${executions.length}] 证据` }
      },
      async finalize({ output }) {
        finalized.push(output)
        return { output: output.replace('[99]', ''), citations: [{ n: 1 }] }
      },
      async close({ runId }) { closed.push(runId) },
    },
    async model(request) {
      requests.push(request)
      assert.ok(responses.length, 'unexpected extra model request')
      return responses.shift()
    },
    onEvent: event => events.push(event),
  }
  return { options, requests, executions, finalized, closed, events }
}

test('premature answer is discarded; model supplies search parameters and decides to follow up', async () => {
  const f = fixture([
    answer('未经查证的答案'), calls(['a', search.name, { query: '验收清单' }]),
    calls(['a', search.name, { query: '豁免条件' }]), answer('见条款 [1][99]'),
  ])
  const result = await runQa(f.options)
  assert.deepEqual(f.requests.map(r => r.tools.map(t => t.name)), [
    [search.name], [search.name], [search.name, clock.name], [search.name, clock.name],
  ])
  assert.ok(f.requests[1].messages[0].content.includes('尚未调用要求的工具'))
  assert.ok(!JSON.stringify(f.requests[1].messages).includes('未经查证'))
  assert.deepEqual(f.executions.map(r => r.arguments.query), ['验收清单', '豁免条件'])
  assert.deepEqual(f.requests.at(-1).messages.filter(m => m.role === 'tool').map(m => m.content), ['[1] 证据', '[2] 证据'])
  assert.deepEqual(f.finalized, ['见条款 [1][99]'])
  assert.equal(result.output, '见条款 [1]')
  assert.deepEqual(result.citations, [{ n: 1 }])
  assert.deepEqual(result.steps.map(s => s.status), ['completed', 'completed'])
  assert.deepEqual(f.events.map(e => e.type), ['tool.start', 'tool.end', 'tool.start', 'tool.end'])
  assert.deepEqual(f.closed, ['test-turn'])
})

test('a forbidden batch never partly executes, and two policy violations fail closed', async () => {
  const f = fixture([calls(['a', search.name], ['b', 'web_search']), answer('跳过检索')])
  await assert.rejects(runQa(f.options), /连续两次/)
  assert.deepEqual(f.executions, [])
  assert.deepEqual(f.finalized, [])
  assert.deepEqual(f.closed, ['test-turn'])
})

test('a greeting exposes no tools and keeps the history within the QA conversation', async () => {
  const f = fixture([answer('你好')], { initialToolChoice: 'none' })
  f.options.history = [{ role: 'user', content: '上一轮' }, { role: 'assistant', content: '上轮答复' }]
  await runQa(f.options)
  assert.deepEqual(f.requests[0].tools, [])
  assert.deepEqual(f.requests[0].messages.slice(1, 3), f.options.history)
  assert.deepEqual(f.executions, [])
})

test('an auto turn may directly answer with visible tools', async () => {
  const f = fixture([answer('翻译结果')], { initialToolChoice: 'auto' })
  assert.equal((await runQa(f.options)).output, '翻译结果')
  assert.equal(f.requests[0].tools.length, 2)
  assert.deepEqual(f.executions, [])
})

test('required allows the model to choose; an external tool needs explicit approval', async () => {
  for (const decision of [undefined, false, 'yes', true]) {
    const f = fixture([calls(['r', remote.name, { url: 'https://example.org' }]), answer('完成')], {
      initialToolChoice: 'required', tools: [search, remote],
    })
    if (decision !== undefined) {
      f.options.approve = async ({ toolCallId, name, arguments: args }) => {
        assert.equal(toolCallId, 'r')
        assert.equal(name, remote.name)
        assert.deepEqual(args, { url: 'https://example.org' })
        return decision
      }
    }
    const { steps } = await runQa(f.options)
    assert.deepEqual(f.requests[0].tools, [search, remote])
    if (decision === true) {
      assert.equal(steps[0].status, 'completed')
      assert.equal(f.executions[0].approved, true)
    } else {
      assert.equal(steps[0].status, 'denied')
      assert.equal(f.executions.length, 0)
      assert.match(f.requests[1].messages.at(-1).content, /未执行/)
    }
  }
})

test('budget exhaustion forces one final tools-disabled step', async () => {
  const f = fixture([calls(['a', clock.name]), answer('资料不足')], {
    initialToolChoice: named(clock.name), maxTurns: 1,
  })
  const { output } = await runQa(f.options)
  assert.equal(output, '资料不足')
  assert.deepEqual(f.requests[1].tools, [])
  assert.match(f.requests[1].messages[0].content, /轮数已用尽/)
  assert.equal(f.requests[1].choice, 'none')
})

test('cancel while awaiting approval completes even if the UI never answers', async () => {
  const f = fixture([calls(['r', remote.name])], { initialToolChoice: 'required', tools: [remote] })
  const controller = new AbortController()
  f.options.signal = controller.signal
  f.options.approve = () => {
    queueMicrotask(() => controller.abort(new Error('用户取消')))
    return new Promise(() => {})
  }
  await assert.rejects(runQa(f.options), /用户取消/)
  assert.deepEqual(f.executions, [])
  assert.deepEqual(f.finalized, [])
  assert.deepEqual(f.closed, ['test-turn'])
})

test('ambiguous transport failure never replays an approved remote invocation', async () => {
  const f = fixture([calls(['r', remote.name])], { initialToolChoice: 'required', tools: [remote] })
  f.options.approve = () => true
  let attempts = 0
  f.options.client.execute = async () => { attempts++; throw new Error('连接中断') }
  await assert.rejects(runQa(f.options), /连接中断/)
  assert.equal(attempts, 1)
  assert.equal(f.requests.length, 1)
  assert.deepEqual(f.finalized, [])
})

test('a named tool absent from the plan is never dispatched', async () => {
  const f = fixture([], { tools: [clock] })
  await assert.rejects(runQa(f.options), /不一致/)
  assert.deepEqual(f.requests, [])
  assert.deepEqual(f.executions, [])
})
