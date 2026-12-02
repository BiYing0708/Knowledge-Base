const deepSeekImageRoleError = 'DeepSeek Messages supports images only in user messages and tool results'
const unmarkedImage = block => block.type === 'image' && block.offloaded !== true

// The old relay settled every final text/image block in order and finished
// with stop. Match both its recorded stream and this plugin's turn metadata.
function isRelaySettlement({ message, stream }) {
  if (!message.content.every(block => block.type === 'text' || block.type === 'image')) return false
  let index = 0
  for (const record of stream.slice(0, -1)) {
    if (record.type === 'text-chunks' && index === 0 && record.index === 0) continue
    const chunk = record.chunk
    if (chunk?.type !== 'block-end' || chunk.index !== index || chunk.block.type !== message.content[index]?.type) return false
    index++
  }
  const end = stream.at(-1)?.chunk
  return index === message.content.length && end?.type === 'finish' && end.reason.kind === 'stop'
}

function legacyMessages(request, candidates, ctx, hasAimTurn) {
  const session = ctx.sessions.get(request.sessionId)
  const owned = new Set()
  for (const seq of session?.surface.nodes ?? []) {
    const event = session.eventAt(seq)
    if (event.type === 'assistant/message' && event.data.message.content.some(unmarkedImage) &&
        isRelaySettlement(event.data) && hasAimTurn(request.sessionId, event.data.turn)) {
      owned.add(event.data.message.id)
    }
  }
  if (!candidates.every(message => owned.has(message.id))) return
  return request.messages.map(message => {
    if (message.role !== 'assistant' || !owned.has(message.id)) return message
    const content = message.content.map(block => unmarkedImage(block) ? { ...block, offloaded: true } : block)
    return { ...message, content }
  })
}

// 0.3.1 saved assistant pictures without the request-only offload mark.
// DSH freezes loop requests, and its durable image/offload event only allows
// user and tool roles. Leave the original session intact.
export function replayLegacyAimImages(request, next, ctx, hasAimTurn) {
  const candidates = request.messages.filter(message => message.role === 'assistant' && message.content.some(unmarkedImage))
  if (!candidates.length) return next()

  return (async function* () {
    let first = true
    let messages
    for await (const chunk of next()) {
      const failure = chunk.type === 'finish' && chunk.reason.kind === 'error' && chunk.reason.failure
      if (first && failure?.code === 'UNSUPPORTED_CONTENT' && failure.message === deepSeekImageRoleError) {
        request.signal.throwIfAborted()
        messages = legacyMessages(request, candidates, ctx, hasAimTurn)
        if (messages) break
      }
      first = false
      yield chunk
    }
    if (messages) {
      // The first stream closed after local validation, before DeepSeek sent HTTP.
      // A new request has no loop identity, so it can enter this path only once.
      request.signal.throwIfAborted()
      yield* ctx.llm.stream({ ...request, messages })
    }
  })()
}
