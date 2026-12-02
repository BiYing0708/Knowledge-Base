import assert from 'node:assert/strict'
import test from 'node:test'
import { projectOffloadedImages } from '@deepseek-ai/dsh-llm'
import { replayLegacyAimImages } from '../src/replay.js'

const picture = Object.freeze({ type: 'image', attachment: Object.freeze({ attachmentId: 'fig-1', name: '样表' }) })
const text = value => ({ type: 'text', text: value })
const rejected = { type: 'finish', reason: { kind: 'error', failure: {
  code: 'UNSUPPORTED_CONTENT', message: 'DeepSeek Messages supports images only in user messages and tool results',
} } }
const done = { type: 'finish', reason: { kind: 'stop' } }

function fixture() {
  const assistant = Object.freeze({ role: 'assistant', id: 'old-answer',
    content: Object.freeze([text('样表 [1]'), picture, text('填写日期。')]) })
  const stream = [
    { type: 'text-chunks', index: 0, texts: ['草稿'] },
    ...assistant.content.map((block, index) => ({ type: 'chunk', chunk: { type: 'block-end', index, block } })),
    { type: 'chunk', chunk: done },
  ]
  const session = { surface: { nodes: [0] },
    eventAt: () => ({ type: 'assistant/message', data: { turn: 1, message: assistant, stream } }) }
  const controller = new AbortController()
  const request = Object.freeze({
    sessionId: 's', provider: 'deepseek', model: 'example', signal: controller.signal,
    messages: Object.freeze([assistant, { role: 'tool', content: [picture] }, { role: 'user', content: [picture] }]),
    tools: [{ name: 'aim_knowledge_qa' }], toolHistory: {},
  })
  const calls = []
  const ctx = { sessions: { get: id => id === 's' ? session : undefined },
    llm: { stream(copy) { calls.push(copy); return [done] } } }
  return { request, ctx, calls, controller, stream }
}

test('repairs known AIM pictures on a request copy while preserving display, tool history and user images', async () => {
  const { request, ctx, calls } = fixture()
  assert.deepEqual(await Array.fromAsync(replayLegacyAimImages(request, () => [rejected], ctx,
    (id, turn) => id === 's' && turn === 1)), [done])
  assert.equal(calls.length, 1)
  const [retry] = calls
  assert.equal(retry.tools, request.tools)
  assert.equal(retry.toolHistory, request.toolHistory)
  assert.equal(retry.signal, request.signal)
  assert.equal(retry.messages[1], request.messages[1])
  assert.equal(retry.messages[2], request.messages[2])
  const projected = projectOffloadedImages(retry.messages, ref => ref.name)
  assert.deepEqual(projected[0].content, [text('样表 [1]'), text('样表'), text('填写日期。')])
  assert.equal(request.messages[0].content[1], picture)
  assert.equal(picture.offloaded, undefined)
  assert.equal(projected[1].content[0], picture)
  assert.equal(projected[2].content[0], picture)
})

test('passes through partial streams, unknown failures, and pictures without AIM provenance', async () => {
  const { request, ctx, calls, stream } = fixture()
  const delta = { type: 'text-delta', index: 0, text: '已有输出' }
  const other = { type: 'finish', reason: { kind: 'error', failure: { code: 'UNSUPPORTED_CONTENT', message: 'different' } } }
  for (const [chunks, knownTurn] of [[[delta, rejected], true], [[other], true], [[rejected], false]]) {
    assert.deepEqual(await Array.fromAsync(replayLegacyAimImages(request, () => chunks, ctx, () => knownTurn)), chunks)
  }
  stream.unshift({ type: 'chunk', chunk: { type: 'block-start', index: 0, blockType: 'text' } })
  assert.deepEqual(await Array.fromAsync(replayLegacyAimImages(request, () => [rejected], ctx, () => true)), [rejected])
  assert.equal(calls.length, 0)
})

test('honors cancellation before submitting the legacy request', async () => {
  const { request, ctx, calls, controller } = fixture()
  controller.abort(new Error('cancelled'))
  await assert.rejects(Array.fromAsync(replayLegacyAimImages(request, () => [rejected], ctx, () => true)), /cancelled/)
  assert.equal(calls.length, 0)
})

test('does not retry if another assistant supplied an unmarked image in the same session', async () => {
  const { request, ctx, calls } = fixture()
  const other = { role: 'assistant', id: 'other-answer', content: [picture] }
  const mixed = { ...request, messages: [...request.messages, other] }
  assert.deepEqual(await Array.fromAsync(replayLegacyAimImages(mixed, () => [rejected], ctx, () => true)), [rejected])
  assert.equal(calls.length, 0)
})
