import { createHash, randomUUID } from 'node:crypto'

// Used only for grouping local history. AIM authenticates every request.
function historyNamespace(origin, bearer) {
  let subject = bearer
  try {
    const jwt = bearer.replace(/^aim_qa_local\./u, '')
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'))
    if (typeof claims.sub === 'string' && claims.sub) subject = claims.sub
  } catch {
    // Opaque credentials still get their own isolated local history.
  }
  return createHash('sha256').update(JSON.stringify([origin.href.replace(/\/$/, ''), subject])).digest('hex')
}

/**
 * AIM owns the signed tool grants and evidence. Each local run keeps only its
 * own receipts so concurrent questions and cancelled turns cannot share them.
 */
export function createAimClient({
  baseUrl = process.env.AIM_QA_BASE_URL || 'http://127.0.0.1:8000',
  token = process.env.AIM_QA_TOKEN,
  refreshToken,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('请设置 AIM_QA_TOKEN 为 AIM 用户登录令牌，然后重新启动 Harness。')
  }
  const origin = new URL(baseUrl)
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password ||
      origin.search || origin.hash) throw new Error('AIM_QA_BASE_URL 必须是 AIM 的 HTTP(S) 服务地址。')
  if (origin.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) {
    throw new Error('连接远程 AIM 服务时，请使用 HTTPS 保护登录令牌。')
  }
  const runs = new Map()
  const namespace = historyNamespace(origin, token.trim())

  async function post(agentId, action, body, signal) {
    const current = refreshToken ? await refreshToken() : token.trim()
    if (historyNamespace(origin, current) !== namespace) throw new Error('本机 AIM 身份已更改，请重新提问。')
    const url = new URL(origin)
    url.pathname = origin.pathname.replace(/\/$/, '') +
      '/api/v1/agents/' + encodeURIComponent(agentId) + '/qa/' + action
    const response = await fetchImpl(url, {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: 'Bearer ' + current, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      // AIM rejected the model's arguments before tool execution. Let the next
      // model step correct them. Transport failures have no such guarantee.
      if (action === 'execute' && response.status === 422 && error?.error?.code === 'validation_error') {
        return { content: error.error.message || '工具参数无效。', is_error: true }
      }
      const hint = response.status === 401 ? '请检查本机 AIM 是否已更新并正在运行，或更新远程登录凭据。' :
        response.status === 404 ? '请检查 AIM 后端版本及所选助手。' : ''
      throw new Error(['AIM ' + action + ' (HTTP ' + response.status + ')', error?.error?.message, hint]
        .filter(Boolean).join(' '))
    }
    return action === 'image' ? response : response.json()
  }

  function requireRun(runId) {
    const run = runs.get(runId)
    if (!run) throw new Error('该轮 AIM 问答已经结束。')
    return run
  }

  return {
    historyNamespace: namespace,
    async prepare({ query, agentId = 'default', sourceIds = [], webEnabled = false, signal }) {
      const plan = await post(agentId, 'plan', {
        query, source_ids: sourceIds, web_enabled: webEnabled,
      }, signal)
      if (!plan.turn_token || !Array.isArray(plan.tools)) throw new Error('AIM 返回了无效的问答策略。')
      const runId = randomUUID()
      runs.set(runId, { agentId, token: plan.turn_token, evidence: [], offset: 0, images: new Map() })
      return {
        runId, systemPrompt: plan.system_prompt, initialToolChoice: plan.initial_tool_choice,
        maxTurns: plan.max_turns, sources: plan.sources,
        tools: plan.tools.map(({ name, description, parameters, requires_approval }) =>
          ({ name, description, parameters, requiresApproval: requires_approval })),
      }
    },
    async execute({ runId, name, arguments: args, approved = false, signal }) {
      const run = requireRun(runId)
      const result = await post(run.agentId, 'execute', {
        turn_token: run.token, name, arguments: args, approved, citation_offset: run.offset,
      }, signal)
      if (typeof result.content !== 'string') throw new Error('AIM 工具未返回有效的内容。')
      const { receipt, citations = [], external_references = [] } = result
      for (const [url, ticket] of Object.entries(result.images || {})) {
        if (typeof ticket === 'string') run.images.set(url, ticket)
      }
      if (citations.length || external_references.length) {
        if (!receipt) throw new Error('AIM 证据缺少校验凭据，请检查后端版本。')
        run.evidence.push({ receipt, citations, external_references })
        run.offset += citations.length
      }
      return { content: result.content, details: result.details, isError: Boolean(result.is_error) }
    },
    imageAccess(runId) {
      const run = requireRun(runId)
      return {
        origin, urls: [...run.images.keys()],
        read(url, signal) {
          const ticket = run.images.get(url)
          if (!ticket) throw new Error('该图片未出现在本轮检索结果中。')
          return post(run.agentId, 'image', { turn_token: run.token, url, ticket }, signal)
        },
      }
    },
    async finalize({ runId, output, signal }) {
      const run = requireRun(runId)
      return post(run.agentId, 'finalize', { turn_token: run.token, output, evidence: run.evidence }, signal)
    },
    close({ runId }) { runs.delete(runId) },
  }
}
