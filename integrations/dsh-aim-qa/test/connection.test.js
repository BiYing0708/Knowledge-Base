import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { connect } from '../src/connection.js'

test('same-user credential refresh is picked up without restarting DSH; account changes stop an open turn', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'qa-binding-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'profile.json')
  const base = 'http://127.0.0.1:8000'
  const token = (sub, n) => 'aim_qa_local.h.' + Buffer.from(JSON.stringify({ sub, n })).toString('base64url') + '.s'
  const publish = (credential, baseUrl = base) => writeFile(path, JSON.stringify({ version: 1, baseUrl, credential }))
  await publish(token('one', 1))
  const seen = []
  const client = await connect({ path, base, bearer: '', fetchImpl: async (_url, init) => {
    seen.push(init.headers.Authorization)
    return Response.json({ turn_token: 'plan', tools: [] })
  } })
  const run = await client.prepare({ query: 'sample' })
  await publish(token('one', 2))
  await client.finalize({ ...run, output: 'ok' })
  await publish(token('two', 1))
  await assert.rejects(client.finalize({ ...run, output: 'x' }), /身份已更改/)
  assert.deepEqual(seen, ['Bearer ' + token('one', 1), 'Bearer ' + token('one', 2)])
  await publish(token('one', 2), 'https://example.org')
  await assert.rejects(connect({ path, base: 'https://example.org', bearer: '' }), /无效/)
})
