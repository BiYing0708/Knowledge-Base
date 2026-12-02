import assert from 'node:assert/strict'
import test from 'node:test'
import { relayAnswer } from '../src/native.js'

const text = value => ({ type: 'text', text: value })
const event = (type, payload = {}) => ({ type, payload })
const delta = value => event('message.delta', { role: 'assistant', delta: value })
const completed = output => event('run.completed', { output, citations: [] })

async function collect(iterable) {
  const values = []
  for await (const value of iterable) values.push(value)
  return values
}

test('streams each delta immediately, then atomically reconciles canonical text and inline images', async () => {
  let resume
  const pause = new Promise(resolve => { resume = resolve })
  const context = { signal: new AbortController().signal }
  const seen = []
  const image = { type: 'image', attachment: { attachmentId: 'photo' } }
  const chunks = relayAnswer(context, {
    async *run() {
      yield event('tool.started', { name: 'search' })
      yield delta('草稿 [2]')
      await pause
      yield completed('定稿 [1]')
    },
    onEvent(value, actualContext) {
      seen.push(value.type)
      assert.equal(actualContext, context)
    },
    answerBlocks(output, citations) {
      assert.equal(output, '定稿 [1]')
      assert.deepEqual(citations, [])
      return [text(output), image]
    },
  }, assert.fail)
  assert.deepEqual((await chunks.next()).value, { type: 'text-delta', index: 0, text: '草稿 [2]' })
  assert.deepEqual(seen, ['tool.started', 'message.delta'])
  resume()
  assert.deepEqual(await collect(chunks), [
    { type: 'block-end', index: 0, block: text('定稿 [1]') },
    { type: 'block-end', index: 1, block: { ...image, offloaded: true } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
})

test('preserves partial output and surfaces the remote failure to the DSH turn', async () => {
  const failures = []
  const stream = relayAnswer({ signal: new AbortController().signal }, {
    run: () => [delta('已收到'), event('run.failed', { error: { message: '检索服务暂不可用' }, partial_output: '已收到 [1]' })],
  }, (error, cancelled) => failures.push([error.message, cancelled]))
  assert.deepEqual(await collect(stream), [
    { type: 'text-delta', index: 0, text: '已收到' },
    { type: 'block-end', index: 0, block: text('已收到 [1]') },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
  assert.deepEqual(failures, [['检索服务暂不可用', false]])
})

test('marks remote cancellation and rejects an empty prematurely closed connection', async () => {
  const context = { signal: new AbortController().signal }
  let cancelled
  await collect(relayAnswer(context, {
    run: () => [event('run.cancelled')],
  }, (_error, wasCancelled) => { cancelled = wasCancelled }))
  assert.equal(cancelled, true)
  await assert.rejects(collect(relayAnswer(context, { run: () => [] }, () => {})), /未收到本轮完成事件/)
})

test('interruption during the stream is propagated to the DSH host', async () => {
  const controller = new AbortController()
  const cause = new Error('user stopped the host')
  const chunks = relayAnswer({ signal: controller.signal }, {
    async *run() {
      yield delta('part')
      controller.abort(cause)
      yield completed('more')
    },
  }, assert.fail)
  await chunks.next()
  await assert.rejects(chunks.next(), error => error === cause)
})
