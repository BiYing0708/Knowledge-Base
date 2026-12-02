import assert from 'node:assert/strict'
import test from 'node:test'
import { registerMetadataApi } from '../src/metadata-api.js'

test('metadata reads use the DSH owner-only exact-route registry and one requested turn', async () => {
  let route
  let reads = 0
  const ctx = { inject(keys, apply) {
    assert.deepEqual(keys, ['connection'])
    apply({ connection: { fetch: { register(value) { route = value } } } })
  } }
  registerMetadataApi(ctx, { snapshot(sessionId, turn) {
    assert.equal(sessionId, 'session-a')
    assert.equal(turn, 3)
    reads++
    return { activities: [{ id: 'tool-a' }], citations: [{}], bindings: 'internal' }
  } })
  const get = query => route.fetch(new Request('http://localhost' + route.path + '?' + query))
  assert.deepEqual(route.methods, ['GET'])
  assert.equal(route.path, '/api/dsh-aim-qa/metadata')
  assert.equal(route.requestBody, 'buffered')
  for (const invalid of ['turn=3', 'sessionId=a', 'sessionId=a&turn=-1', 'sessionId=a&turn=9007199254740992',
    'sessionId=a&turn=1&turn=2', 'sessionId=a&sessionId=b&turn=1']) {
    assert.equal((await get(invalid)).status, 400)
  }
  assert.equal(reads, 0)
  const response = await get('sessionId=session-a&turn=3')
  assert.match(response.headers.get('Cache-Control'), /no-store/u)
  assert.deepEqual(await response.json(), { activities: [{ id: 'tool-a' }], citations: [{}] })
  assert.equal(reads, 1)
})
