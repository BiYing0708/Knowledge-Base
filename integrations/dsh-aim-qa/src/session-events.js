import { createHash } from 'node:crypto'
import { z } from 'zod'

const activitySchema = z.object({
  id: z.string(), kind: z.enum(['tool', 'model']), status: z.string(),
  label: z.string().optional(), name: z.string().optional(), args: z.string().optional(),
  ms: z.number().optional(), summary: z.string().optional(),
})
const citationSchema = z.object({
  n: z.number().optional(), kind: z.enum(['internal', 'external']),
  source_id: z.string().optional(), source_name: z.string().optional(), chunk_id: z.string().optional(),
  heading: z.string().optional(), filename: z.string().optional(), snippet: z.string().optional(),
  original_text: z.string().optional(), source: z.string().optional(), title: z.string().optional(),
  url: z.string().optional(), summary: z.string().optional(),
  event_refs: z.array(z.object({ title: z.string(), content: z.string() })).optional(),
})
const spec = {
  name: 'dsh_aim_qa', version: 1, layout: 'per-record',
  tables: {
    bindings: { valueSchema: z.string().min(1) },
    activities: { valueSchema: z.array(activitySchema) },
    citations: { valueSchema: z.array(citationSchema) },
  },
}

// The host JSON backend requires filename-safe keys. A tuple distinguishes any
// account, service or session names containing delimiters and keeps names out of paths.
function key(sessionId, field) {
  return createHash('sha256').update(JSON.stringify([sessionId, field])).digest('hex')
}

function fold(rows, item) {
  if (item.kind === 'terminal') {
    return rows.map(row => ['active', 'waiting'].includes(row.status)
      ? { ...row, status: item.status, ...(item.summary ? { summary: item.summary } : {}) } : row)
  }
  const index = rows.findIndex(row => row.id === item.id)
  if (index === -1) return [...rows, item]
  return rows.map((row, i) => i === index ? { ...row, ...item } : row)
}

export async function openAimMetadata(ctx) {
  const domain = await ctx.storageDomain.open(spec)
  const bindings = domain.table('bindings')
  const activities = domain.table('activities')
  const citations = domain.table('citations')
  const pending = new Map()
  ctx.effect(() => async () => {
    await Promise.allSettled(pending.values())
    await domain.close()
  })
  return {
    thread: (sessionId, accountAgent) => bindings.get(key(sessionId, accountAgent)),
    bind: (sessionId, accountAgent, threadId) => bindings.put(key(sessionId, accountAgent), threadId),
    citations: (sessionId, turn, rows) => citations.put(key(sessionId, turn), rows),
    snapshot(sessionId, turn) {
      const id = key(sessionId, turn)
      return { activities: activities.get(id) || [], citations: citations.get(id) || [] }
    },
    activity(sessionId, turn, item) {
      const id = key(sessionId, turn)
      // Serialize first insertion and later updates as one operation. Other
      // turns can proceed independently, and one rejected write cannot poison a queue.
      const task = (pending.get(id) || Promise.resolve()).catch(() => {}).then(() => {
        const rows = activities.get(id) || []
        return activities.put(id, fold(rows, item))
      })
      pending.set(id, task)
      return task.finally(() => { if (pending.get(id) === task) pending.delete(id) })
    },
  }
}
