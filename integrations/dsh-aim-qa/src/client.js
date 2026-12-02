const API = '/api/v1'
const TERMINAL = new Set(['run.completed', 'run.failed', 'run.cancelled'])
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
const MAX_IMAGE_BYTES = 20 * 1024 * 1024

function segment(value) {
  if (typeof value !== 'string' || !value || value === '.' || value === '..' || /[/\\]/u.test(value)) {
    throw new Error('AIM 资源标识无效')
  }
  return encodeURIComponent(value)
}

function threadRoute(agentId, threadId) {
  return `${API}/agents/${segment(agentId)}/threads/${segment(threadId)}`
}

function normalizeBase(value) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('请将 AIM 地址设置为 HTTP 或 HTTPS 服务地址')
  }
  return url.href.replace(/\/+$/u, '')
}

function boundedSignal(signal) {
  const timeout = AbortSignal.timeout(30_000)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function waitFor(promise, signal) {
  if (!signal) return promise
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export class AimHttpError extends Error {
  constructor(status, code, detail) {
    super(`AIM HTTP ${status}${code ? ' (' + code + ')' : ''}${detail ? ' · ' + detail : ''}`)
    this.status = status
    this.code = code
  }
}

async function checked(response) {
  if (response.ok) return response
  const body = await response.json().catch(() => ({}))
  // Validation errors can echo submitted credentials in their "input" field.
  const detail = body?.error?.message ?? body?.detail
  throw new AimHttpError(response.status, body?.error?.code, typeof detail === 'string' ? detail : '')
}

function parseFrame(frame) {
  const data = []
  let type = ''
  for (const line of frame.split(/\r?\n/u)) {
    if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
    if (line.startsWith('event:')) type = line.slice(6).trim()
  }
  if (!data.length) return null
  let event
  try { event = JSON.parse(data.join('\n')) } catch { throw new Error('AIM 返回了无法解析的流事件') }
  if (event?.version !== 1 || typeof event.type !== 'string' || typeof event.run_id !== 'string' ||
      !Number.isInteger(event.sequence) || !event.payload || typeof event.payload !== 'object' ||
      (type && type !== event.type)) {
    throw new Error('AIM 流事件的格式或版本不受支持')
  }
  return event
}

async function* frames(body) {
  if (!body) throw new Error('AIM 响应缺少问答事件流')
  let buffer = ''
  const decoder = new TextDecoder()
  for await (const part of body) {
    buffer += decoder.decode(part, { stream: true })
    let boundary
    while ((boundary = /\r?\n\r?\n/u.exec(buffer))) {
      yield buffer.slice(0, boundary.index)
      buffer = buffer.slice(boundary.index + boundary[0].length)
    }
  }
  buffer += decoder.decode()
  if (buffer.trim()) yield buffer
}

function imageRoute(baseUrl, input) {
  const base = new URL(baseUrl)
  const url = new URL(input, base.origin)
  if (base.origin !== url.origin || url.username || url.password || url.hash) {
    throw new Error('仅可读取当前 AIM 服务的文档图片')
  }
  const prefix = base.pathname.replace(/\/+$/u, '')
  const path = prefix && url.pathname.startsWith(prefix + '/') ? url.pathname.slice(prefix.length) : url.pathname
  if (!/^\/api\/v1\/sources\/[^/]+\/assets\/[^/]+\/images\/.+/u.test(path) ||
      [...url.searchParams.keys()].some(key => key !== 'publication')) {
    throw new Error('无效的 AIM 文档图片地址')
  }
  for (const part of path.slice(1).split('/')) {
    const decoded = decodeURIComponent(part)
    if (!decoded || decoded === '.' || decoded === '..' || /[/\\\u0000]/u.test(decoded)) {
      throw new Error('无效的 AIM 文档图片路径')
    }
  }
  return path + url.search
}

export class AimClient {
  #fetch
  #credentials
  #session
  #pending

  constructor({ baseUrl = 'http://127.0.0.1:8000', name = '', email = '', password = '', token = '' } = {}, fetchImpl = globalThis.fetch) {
    this.baseUrl = normalizeBase(baseUrl)
    this.#credentials = { name: name.trim(), email: email.trim(), password, token: token.trim() }
    this.#fetch = fetchImpl
  }

  async #send(path, { method = 'GET', body, token, signal, accept = 'application/json' } = {}) {
    const headers = { Accept: accept }
    if (token) headers.Authorization = 'Bearer ' + token
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    let response
    try {
      response = await this.#fetch(this.baseUrl + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal, redirect: 'error',
      })
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      throw new Error(`无法连接 AIM 服务 ${this.baseUrl}，请检查服务地址和网络`, { cause: error })
    }
    return checked(response)
  }

  async #login() {
    const { name, email, password } = this.#credentials
    let { token } = this.#credentials
    const signal = boundedSignal()
    if (!token) {
      const status = await (await this.#send(API + '/auth/status', { signal })).json()
      let body
      if (status.mode === 'local') {
        if (!name) throw new Error('请在 AIM 插件设置中填写与网页端一致的登录姓名')
        body = { name }
      } else if (status.mode === 'password') {
        if (!email || !password) throw new Error('请在 AIM 插件中使用个人邮箱和密码登录')
        body = { email, password }
      } else {
        throw new Error('AIM 返回了未知的登录方式')
      }
      const auth = await (await this.#send(API + '/auth/login', { method: 'POST', body, signal })).json()
      token = auth.access_token
      if (typeof token !== 'string' || !token) throw new Error('AIM 登录响应缺少访问令牌')
    }
    const user = await (await this.#send(API + '/auth/me', { token, signal })).json()
    if (!user?.id) throw new Error('AIM 无法确认当前用户身份')
    this.#session = { token, user }
    return this.#session
  }

  async #authenticated(signal) {
    signal?.throwIfAborted()
    if (this.#session) return this.#session
    this.#pending ??= this.#login().finally(() => { this.#pending = undefined })
    return waitFor(this.#pending, signal)
  }

  async identity(signal) {
    return (await this.#authenticated(signal)).user
  }

  async #request(path, options) {
    const session = await this.#authenticated(options.signal)
    try {
      return await this.#send(path, { ...options, token: session.token })
    } catch (error) {
      if (error.status !== 401) throw error
      if (this.#session === session) this.#session = undefined
      if (this.#credentials.token) throw error
      // A 401 from the authentication dependency means the route did not execute.
      // Never retry an ask after a transport failure or an interrupted stream.
      const renewed = await this.#authenticated(options.signal)
      if (renewed.user.id !== session.user.id) throw new Error('AIM 登录身份已更改，请开始新的问答会话')
      return this.#send(path, { ...options, token: renewed.token })
    }
  }

  async #json(path, method, body, signal) {
    return (await this.#request(path, { method, body, signal: boundedSignal(signal) })).json()
  }

  agent(id = 'default', signal) {
    return this.#json(API + '/agents/' + segment(id), 'GET', undefined, signal)
  }

  createThread(agentId, title, signal) {
    return this.#json(`${API}/agents/${segment(agentId)}/threads`, 'POST', { title }, signal)
  }

  messages(agentId, threadId, signal) {
    return this.#json(threadRoute(agentId, threadId) + '/messages', 'GET', undefined, signal)
  }

  async *ask(agentId, threadId, body, signal) {
    const response = await this.#request(threadRoute(agentId, threadId) + '/ask', {
      method: 'POST', body, signal, accept: 'text/event-stream',
    })
    if (!response.headers.get('Content-Type')?.toLowerCase().startsWith('text/event-stream')) {
      await response.body?.cancel()
      throw new Error('AIM 服务返回了非问答流响应，请检查 API 地址')
    }
    let terminal = false
    try {
      for await (const frame of frames(response.body)) {
        const event = parseFrame(frame)
        if (!event) continue
        if (terminal) throw new Error('AIM 在问答结束后发送了额外事件')
        terminal = TERMINAL.has(event.type)
        yield event
      }
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      if (error instanceof TypeError) throw new Error('AIM 问答流连接已中断', { cause: error })
      throw error
    }
    if (!terminal) throw new Error('AIM 问答流中断，尚未收到结束事件')
  }

  cancel(agentId, threadId, runId, signal) {
    const path = threadRoute(agentId, threadId) + '/runs/' + segment(runId) + '/cancel'
    return this.#json(path, 'POST', undefined, signal)
  }

  decide(agentId, threadId, runId, toolCallId, allowed, reason, signal) {
    const path = threadRoute(agentId, threadId) + '/runs/' + segment(runId) +
      '/tool-calls/' + segment(toolCallId) + (allowed ? '/approve' : '/reject')
    return this.#json(path, 'POST', allowed ? undefined : { reason }, signal)
  }

  chunk(sourceId, chunkId, signal) {
    return this.#json(`${API}/sources/${segment(sourceId)}/chunks/${segment(chunkId)}`, 'GET', undefined, signal)
  }

  async image(input, signal) {
    const response = await this.#request(imageRoute(this.baseUrl, input), {
      signal: boundedSignal(signal), accept: 'image/*',
    })
    const mediaType = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase()
    if (!IMAGE_TYPES.has(mediaType) || Number(response.headers.get('Content-Length')) > MAX_IMAGE_BYTES) {
      await response.body?.cancel()
      throw new Error('AIM 图片格式不受支持或超过 20 MiB')
    }
    if (!response.body) throw new Error('AIM 图片响应缺少内容')
    let size = 0
    const parts = []
    for await (const part of response.body) {
      size += part.byteLength
      if (size > MAX_IMAGE_BYTES) throw new Error('AIM 图片超过 20 MiB')
      parts.push(part)
    }
    if (!size) throw new Error('AIM 图片内容为空')
    return { bytes: Buffer.concat(parts, size), mediaType }
  }
}
