// The DSH Connection service authenticates the transport and only dispatches
// exact Fetch routes to owner peers (including in-process desktop requests).
export function registerMetadataApi(ctx, metadata) {
  ctx.inject(['connection'], scope => {
    scope.connection.fetch.register({
      path: '/api/dsh-aim-qa/metadata',
      methods: ['GET'],
      requestBody: 'buffered',
      async fetch(request) {
        const params = new URL(request.url).searchParams
        const sessionId = params.get('sessionId')
        const rawTurn = params.get('turn')
        const turn = Number(rawTurn)
        const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
        if (!sessionId?.trim() || params.getAll('sessionId').length !== 1 || params.getAll('turn').length !== 1 ||
            !/^[1-9]\d*$/u.test(rawTurn) || !Number.isSafeInteger(turn)) {
          return Response.json({ error: 'Invalid sessionId or turn' }, { status: 400, headers })
        }
        const { activities, citations } = metadata.snapshot(sessionId, turn)
        return Response.json({ activities, citations }, { headers })
      },
    })
  })
}
