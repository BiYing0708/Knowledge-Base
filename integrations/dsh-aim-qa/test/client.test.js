import assert from 'node:assert/strict'
import test from 'node:test'
import { createAimClient } from '../src/client.js'

const ok = value => Response.json(value)

test('local history follows the AIM instance and subject across login token renewals', () => {
  const bearer = (sub, exp) => 'h.' + Buffer.from(JSON.stringify({ sub, exp })).toString('base64url') + '.s'
  const namespace = (sub, exp, baseUrl) => createAimClient({ token: bearer(sub, exp), baseUrl }).historyNamespace
  assert.equal(namespace('alice', 1), namespace('alice', 2))
  assert.notEqual(namespace('alice', 1), namespace('bob', 1))
  assert.notEqual(namespace('alice', 1), namespace('alice', 1, 'https://example.org'))
})

test('two simultaneous turns keep evidence, citation numbering and cleanup independent', async () => {
  const requests = []
  const client = createAimClient({ token: 'unit-test', fetchImpl: async (url, init) => {
    assert.equal(init.redirect, 'error')
    assert.equal(init.headers.Authorization, 'Bearer unit-test')
    const body = JSON.parse(init.body)
    requests.push([url.pathname, body])
    if (url.pathname.endsWith('/plan')) return ok({
      turn_token: body.query, tools: [], max_turns: 2, system_prompt: 'local', initial_tool_choice: 'auto',
    })
    if (url.pathname.endsWith('/execute')) return ok({
      content: 'evidence', citations: [{ n: body.citation_offset + 1 }], receipt: 'signed',
    })
    return ok({ output: body.output, citations: [] })
  } })
  const first = await client.prepare({ query: 'a', sourceIds: ['src'] })
  const second = await client.prepare({ query: 'b', agentId: 'another', webEnabled: true })
  assert.notEqual(first.runId, 'a')
  for (const run of [first, second, first]) {
    await client.execute({ runId: run.runId, name: 'search_context', arguments: { query: 'lookup' } })
  }
  await client.finalize({ runId: first.runId, output: 'text [2]' })
  assert.deepEqual(requests[0], ['/api/v1/agents/default/qa/plan', { query: 'a', source_ids: ['src'], web_enabled: false }])
  assert.deepEqual(requests.slice(2, 5).map(([, b]) => [b.turn_token, b.citation_offset]), [['a', 0], ['b', 0], ['a', 1]])
  assert.deepEqual(requests[5][1].evidence.map(e => e.citations[0].n), [1, 2])
  client.close(first)
  await assert.rejects(client.finalize({ runId: first.runId, output: '' }))
})

test('raises an actionable authentication error without echoing credentials', async () => {
  const client = createAimClient({ token: 'private-value', fetchImpl: async () => new Response('', { status: 401 }) })
  await assert.rejects(client.prepare({ query: 'hello' }), e => /401/.test(e.message) && !e.message.includes('private-value'))
  assert.throws(() => createAimClient({ token: 'a', baseUrl: 'https://user:pass@example.org' }))
  assert.throws(() => createAimClient({ token: 'a', baseUrl: 'http://example.org' }))
})

test('confirmed argument errors are tool feedback; ambiguous gateway errors abort the turn', async () => {
  let status = 422
  const client = createAimClient({ token: 'fixture', fetchImpl: async url =>
    url.pathname.endsWith('/plan')
      ? ok({ turn_token: 'turn', tools: [] })
      : Response.json({ error: { code: 'validation_error', message: 'invalid query' } }, { status }),
  })
  const run = await client.prepare({ query: 'hello' })
  const call = { ...run, name: 'search_context', arguments: {} }
  const invalid = await client.execute(call)
  assert.equal(invalid.isError, true)
  assert.equal(invalid.content, 'invalid query')
  status = 502
  await assert.rejects(client.execute(call), /HTTP 502/)
  client.close(run)
})
