import assert from 'node:assert/strict'
import test from 'node:test'
import { openAimMetadata } from '../src/session-events.js'

function memory() {
  const tables = new Map()
  return {
    storageDomain: {
      async open(spec) {
        return {
          close: async () => {},
          table(name) {
            if (!tables.has(name)) tables.set(name, new Map())
            const records = tables.get(name)
            return {
              get: key => records.get(key),
              async put(key, value) {
                await Promise.resolve()
                assert.match(key, /^[a-f0-9]{64}$/u)
                records.set(key, spec.tables[name].valueSchema.parse(value))
              },
            }
          },
        }
      },
    },
    effect: () => {},
  }
}

test('metadata is keyed by exact session, account and turn, and concurrent updates preserve ordered activity', async () => {
  const ctx = memory()
  const meta = await openAimMetadata(ctx)
  await meta.bind('abc:', 'user', 'thread-a')
  await meta.bind('abc', ':user', 'thread-b')
  assert.equal(meta.thread('abc:', 'user'), 'thread-a')
  assert.equal(meta.thread('abc', ':user'), 'thread-b')
  assert.equal(meta.thread('abc:', ':user'), undefined)
  await Promise.all([
    meta.activity('abc', 1, { id: 'a', kind: 'model', status: 'active', label: '第一轮' }),
    meta.activity('abc', 1, { id: 'b', kind: 'tool', status: 'active', name: 'lookup' }),
    meta.activity('abc', 1, { id: 'b', kind: 'tool', status: 'done', ms: 30 }),
    meta.activity('abc', 1, { kind: 'terminal', status: 'done' }),
    meta.citations('abc', 1, [{ kind: 'internal', n: 1, heading: '第一章' }]),
  ])
  assert.deepEqual(meta.snapshot('abc', 2), { activities: [], citations: [] })
  assert.deepEqual(meta.snapshot('abc:', 1), { activities: [], citations: [] })
  const reopened = await openAimMetadata(ctx)
  assert.deepEqual(reopened.snapshot('abc', 1), {
    activities: [{ id: 'a', kind: 'model', status: 'done', label: '第一轮' },
      { id: 'b', kind: 'tool', status: 'done', name: 'lookup', ms: 30 }],
    citations: [{ kind: 'internal', n: 1, heading: '第一章' }],
  })
})
