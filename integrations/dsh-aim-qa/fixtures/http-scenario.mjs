// Invoked by apps/api/tests/test_dsh_aim_qa_roundtrip.py against an isolated AIM server.
import assert from 'node:assert/strict'
import { createAimClient } from '../src/client.js'
import { runQa } from '../src/loop.js'

const client = createAimClient()
const agentId = process.env.QA_TEST_AGENT
const sourceIds = [process.env.QA_TEST_SOURCE]
const answer = content => ({ content, toolCalls: [] })
const invoke = (id, name, args) => ({ content: '', toolCalls: [{ id, name, arguments: args }] })

async function scenario(query, options, responses) {
  const result = await runQa({
    client, query, agentId, ...options,
    model(request) {
      assert.ok(responses.length > 0, 'unexpected extra call to the scripted model')
      return responses.shift()(request)
    },
  })
  assert.equal(responses.length, 0)
  return result
}

const knowledge = await scenario('验收需要哪些材料，有哪些例外？', { sourceIds }, [
  request => {
    assert.deepEqual(request.tools.map(tool => tool.name), ['search_context'])
    return answer('模型抢答')
  },
  () => invoke('s1', 'search_context', { query: '签字清单' }),
  request => {
    assert.match(request.messages.at(-1).content, /纸质签字清单/)
    assert.ok(!request.tools.some(tool => tool.name === 'web_search' || tool.requiresApproval))
    return invoke('s2', 'search_context', { query: '豁免' })
  },
  request => {
    assert.match(request.messages.at(-1).content, /线上验收可用电子签名/)
    assert.match(request.messages.at(-1).content, /\[2\]/)
    return answer('需签字清单[1]，线上可用电子签名[2]。[99]')
  },
])
assert.equal(knowledge.output, '需签字清单[1]，线上可用电子签名[2]。')
assert.deepEqual(knowledge.citations.map(c => [c.chunk_id, c.source_id, c.n]), [
  ['forms', sourceIds[0], 1], ['exception', sourceIds[0], 2],
])

const url = 'https://example.org/releases/7'
const online = await scenario('本周最新发布的版本是什么？', { webEnabled: true }, [
  request => {
    assert.deepEqual(request.tools.map(tool => tool.name), ['get_time'])
    return invoke('clock', 'get_time', {})
  },
  () => invoke('search', 'web_search', { query: 'release date', count: 1 }),
  request => {
    assert.match(request.messages.at(-1).content, /https:\/\/example.org\/releases\/7/)
    return invoke('open', 'open_webpage', { url })
  },
  request => {
    assert.match(request.messages.at(-1).content, /Version 7.2/)
    return answer(`Version 7.2 ([Release](${url})).`)
  },
])
assert.ok(online.citations.some(item => item.url === url && item.mapped))

for (const approved of [false, true]) {
  const mcp = await scenario('请检索外部来源', {
    webEnabled: true,
    approve: ({ arguments: args }) => {
      assert.deepEqual(args, { label: '验收' })
      return approved
    },
  }, [
    request => {
      assert.equal(request.tools.find(tool => tool.name === 'mcp__fixture__lookup').requiresApproval, true)
      return invoke('lookup', 'mcp__fixture__lookup', { label: '验收' })
    },
    request => {
      assert.match(request.messages.at(-1).content, approved ? /fixture:验收/ : /未获用户批准/)
      return answer(approved ? '已查' : '未查')
    },
  ])
  assert.equal(mcp.steps[0].status, approved ? 'completed' : 'denied')
}
process.stdout.write(JSON.stringify({ output: knowledge.output, citations: knowledge.citations }))
