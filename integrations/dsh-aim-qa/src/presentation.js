import { fromMarkdown } from 'mdast-util-from-markdown'

const clean = value => typeof value === 'string' ? value.trim() : ''
const raster = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const inlineText = value => value.replace(/\s+/gu, ' ').replace(/[\\*_[\]()<>!#|&~\x60]/gu, '\\$&')

// Only project model phases and tool metadata that AIM actually exposes.
export function makeActivity(event) {
  const { type, turn, payload } = event
  const duration = Number.isFinite(payload.duration_ms) ? { ms: payload.duration_ms } : {}
  if (type === 'turn.started') {
    return { kind: 'model', id: 'model-' + turn, label: '思考 · 第 ' + turn + ' 轮', status: 'active' }
  }
  if (type === 'message.completed' && payload.message?.role === 'assistant') {
    return { kind: 'model', id: 'model-' + turn,
      label: (payload.has_tool_calls ? '思考' : '生成回答') + ' · 第 ' + turn + ' 轮',
      status: 'done', ...duration }
  }
  const terminal = { 'run.completed': 'done', 'run.failed': 'error', 'run.cancelled': 'cancelled' }[type]
  if (terminal) return { kind: 'terminal', status: terminal }
  if (!type.startsWith('tool.') || !payload.tool_call_id) return null
  const status = { 'tool.started': 'active', 'tool.progress': 'active', 'tool.completed': 'done',
    'tool.failed': 'error', 'tool.approval_required': 'waiting' }[type]
  if (!status) return null
  const activity = { kind: 'tool', id: 'tool-' + payload.tool_call_id, status, ...duration }
  if (payload.name) activity.name = clean(payload.name)
  if (payload.label) activity.label = clean(payload.label)
  // Other tools can receive credentials or large documents. Never persist raw arguments.
  for (const key of ['query', 'keyword', 'keywords', 'heading']) {
    const value = clean(payload.arguments?.[key])
    if (value) { activity.args = value.slice(0, 200); break }
  }
  const summary = clean(payload.error?.message) || clean(payload.message)
  if (summary) activity.summary = summary.slice(0, 400)
  else if (Number.isFinite(payload.details?.count)) activity.summary = '结果数 ' + payload.details.count
  return activity
}

export async function prepareCitations(citations, readChunk, signal) {
  const rows = []
  const chunks = new Map()
  for (const citation of Array.isArray(citations) ? citations : []) {
    if (!citation || typeof citation !== 'object') continue
    const row = { kind: citation.kind === 'external' ? 'external' : 'internal' }
    if (Number.isSafeInteger(citation.n) && citation.n > 0) row.n = citation.n
    for (const field of ['source_id', 'source_name', 'chunk_id', 'heading', 'filename', 'snippet', 'source', 'url', 'title', 'summary']) {
      if (clean(citation[field])) row[field] = clean(citation[field])
    }
    const event = citation.event_refs?.find(ref => clean(ref?.title) || clean(ref?.content))
    if (event) row.event_refs = [{ title: clean(event.title), content: clean(event.content) }]
    rows.push(row)
    if (row.kind !== 'internal' || !row.source_id || !row.chunk_id) continue
    const key = JSON.stringify([row.source_id, row.chunk_id])
    if (!chunks.has(key)) chunks.set(key, [])
    chunks.get(key).push(row)
  }
  // Fetch each distinct original once, with bounded concurrency and a shared time budget.
  const queue = [...chunks.values()].values()
  const budget = AbortSignal.timeout(5000)
  const requestSignal = signal ? AbortSignal.any([signal, budget]) : budget
  async function enrich() {
    for (const group of queue) {
      signal?.throwIfAborted()
      if (budget.aborted) break
      const first = group[0]
      try {
        const chunk = await readChunk(first.source_id, first.chunk_id, requestSignal)
        if (clean(chunk.content)) for (const row of group) row.original_text = chunk.content
      } catch { signal?.throwIfAborted() }
    }
  }
  await Promise.all(Array.from({ length: Math.min(chunks.size, 4) }, enrich))
  return rows
}

function spans(body, includeEvidenceText = false) {
  const nodes = []
  const definitions = new Map()
  let marker
  function adjacent(start) {
    return marker && /^[ \t]*(?:\r?\n[ \t]*){0,2}$/u.test(body.slice(marker.end, start))
  }
  function take(url, finish, identifier) {
    if (!marker || !(url || identifier)) return
    let begin = marker.start
    if (marker.kind === 'address' && ((body[begin - 1] === '（' && body[finish] === '）') ||
        (body[begin - 1] === '(' && body[finish] === ')'))) {
      begin--
      finish++
    }
    nodes.push({ url, identifier, prose: marker.kind,
      position: { start: { offset: begin }, end: { offset: finish } } })
    marker = undefined
  }
  function prose(node) {
    const start = node.position.start.offset
    const end = node.position.end.offset
    const raw = body.slice(start, end)
    if (!adjacent(start)) marker = undefined
    if (node.type !== 'text') {
      if (!node.lang && !node.meta && !/[\r\n]/u.test(node.value)) take(node.value.trim(), end)
      marker = undefined
      return
    }
    function takeText(offset) {
      const match = /^[ \t]*(?:\r?\n[ \t]*)?([^\s`<>，。；（）()[\]]+)/u.exec(raw.slice(offset))
      if (match) take(match[1], start + offset + match[0].length)
    }
    if (marker) takeText(0)
    // Only prose labels may introduce these special forms, including a one-line
    // literal block immediately after an explicit resource label.
    for (const match of raw.matchAll(/(?:实际地址见知识库资源[：:]|(?<!不)同目录)/gu)) {
      const offset = match.index + match[0].length
      marker = { kind: match[0] === '同目录' ? 'sibling' : 'address', start: start + match.index, end: start + offset }
      takeText(offset)
    }
  }
  function visit(node, evidenceText = includeEvidenceText, answerProse = !includeEvidenceText) {
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url)
    if (node.type === 'link' || node.type === 'linkReference') {
      const start = nodes.length
      for (const child of node.children) visit(child, false, false)
      if (nodes.length === start) {
        if (answerProse && marker?.kind === 'address' && adjacent(node.position.start.offset)) {
          take(node.url, node.position.end.offset, node.identifier)
          return
        }
        const alt = node.children.map(item => item.value || '').join('')
        nodes.push({ ...node, alt, link: true })
      } else if (node.children.length === 1 && ['image', 'imageReference'].includes(node.children[0].type)) {
        nodes[start] = { ...nodes[start], position: node.position }
      }
      return
    } else if (node.type === 'image' || node.type === 'imageReference') {
      nodes.push(node)
    } else if (evidenceText && (node.type === 'inlineCode' || node.type === 'text')) {
      // Chunk excerpts can lose the Markdown delimiters around a complete asset path.
      for (const url of node.value.split(/[\s<>"'`，；：]+/u)) {
        if (url.includes('/images/')) nodes.push({ url, position: node.position })
      }
    } else if (answerProse && ['text', 'inlineCode', 'code'].includes(node.type)) {
      if (node.type !== 'code' || marker?.kind === 'address') prose(node)
    } else if (node.type === 'html') {
      for (const tag of node.value.matchAll(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/giu)) {
        const attrs = new Map()
        for (const attr of tag[0].matchAll(/\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gu)) {
          attrs.set(attr[1].toLowerCase(), (attr[2] ?? attr[3] ?? attr[4]).replaceAll('&amp;', '&'))
        }
        const start = node.position.start.offset + tag.index
        nodes.push({ url: attrs.get('src'), alt: attrs.get('alt'),
          position: { start: { offset: start }, end: { offset: start + tag[0].length } } })
      }
    }
    for (const child of node.children || []) visit(child, evidenceText, answerProse)
  }
  visit(fromMarkdown(body))
  return nodes.map(node => ({ start: node.position.start.offset, end: node.position.end.offset,
    link: node.link, prose: node.prose, url: node.url ?? definitions.get(node.identifier), alt: clean(node.alt) || '文档插图' }))
}

const rasterFilename = /\.(?:png|jpe?g|gif|webp)$/iu
const relativeAsset = /^(?:\.\/)?[^/:\\]+\.assets\/images\/.+$/iu

function candidates(href, apiBase, sourceIds) {
  if (!href || href.startsWith('//') || /[\\\u0000-\u001f]/u.test(href)) return []
  try {
    const rawPath = href.split(/[?#]/u, 1)[0].replace(/^\.\//u, '')
    for (const segment of rawPath.split('/')) {
      const decoded = decodeURIComponent(segment)
      if (decoded === '.' || decoded === '..' || /[\\/\u0000-\u001f\u007f]|%[\da-f]{2}/iu.test(decoded)) return []
    }
    const base = new URL(apiBase)
    const url = new URL(href, base.origin)
    if (url.origin !== base.origin || url.username || url.password || url.hash ||
        [...url.searchParams.keys()].some(key => key !== 'publication') ||
        url.searchParams.getAll('publication').length > 1 || url.searchParams.get('publication') === '') return []
    const prefix = base.pathname.replace(/\/+$/u, '')
    const path = prefix && url.pathname.startsWith(prefix + '/') ? url.pathname.slice(prefix.length) : url.pathname
    if (!rasterFilename.test(decodeURIComponent(path)) || path.includes('//')) return []
    if (/^\/api\/v1\/sources\/[^/]+\/assets\/[^/]+\.assets\/images\/.+$/u.test(path)) return [path + url.search]
    if (!relativeAsset.test(href)) return []
    return [...new Set(sourceIds || [])].filter(id => typeof id === 'string' && id &&
      id !== '.' && id !== '..' && !/[\\/]/u.test(id))
      .map(id => '/api/v1/sources/' + encodeURIComponent(id) + '/assets' + path + url.search)
  } catch { return [] }
}

// An abbreviated filename can only identify an asset when a cited source supplies its path.
function abbreviatedName(href) {
  if (!href) return ''
  try {
    const name = decodeURIComponent(href.replace(/^(?:\.\.\.|…|\.)\//u, ''))
    return rasterFilename.test(name) && !/[/\\:?#\u0000-\u001f]/u.test(name) ? name : ''
  } catch { return '' }
}

function recordPath(records, path, apiBase) {
  const url = new URL(path, apiBase)
  const key = decodeURIComponent(url.pathname)
  if (!records.has(key)) records.set(key, new Map())
  records.get(key).set(url.searchParams.get('publication'), path)
}

function citationImages(citations, apiBase) {
  const records = new Map()
  for (const row of citations || []) {
    if (row.kind === 'external' || !clean(row.source_id)) continue
    const sourceRoot = '/api/v1/sources/' + encodeURIComponent(row.source_id) + '/assets/'
    for (const content of new Set([clean(row.original_text), clean(row.snippet)])) {
      if (!content.includes('/images/')) continue
      for (const span of spans(content, true)) {
        for (const path of candidates(span.url, apiBase, [row.source_id])) {
          if (!path.startsWith(sourceRoot)) continue
          recordPath(records, path, apiBase)
        }
      }
    }
  }
  return records
}

// AIM can emit a placeholder link followed by an explicit original URL or a shortened filename.
const annotation = /^[ \t]*[（(][ \t]*(?:原图(?:链接|地址|路径)[：:]|知识库返回的相对资源路径(?:名)?为)[ \t]*(?:`([^`\r\n]+)`|`?([^`\s，,）)]+))[ \t]*(?:[，,][ \t]*需在原文文档中打开查看)?[ \t]*[）)]/u

function preferredPaths(editions) {
  if (!editions) return []
  if (editions.size === 1) return [...editions.values()]
  return [...editions].filter(([publication]) => publication !== null).map(([, path]) => path)
}

function pathsNamed(records, name) {
  const paths = []
  for (const [key, editions] of records) {
    if (key.endsWith('/' + name)) paths.push(...preferredPaths(editions))
  }
  return paths
}

// An explicit "same directory" reference inherits both the directory and the
// publication. Citation numbers constrain that inference when AIM supplies them.
function siblingPaths(span, body, anchors, citations, records, apiBase) {
  const name = abbreviatedName(span.url)
  if (!name || /[%/\\]/u.test(name) || span.url.includes('/')) return []
  const references = /^[ \t]*((?:\[\d+\][ \t]*)+)/u.exec(body.slice(span.end))
  const numbers = new Set(references?.[1].match(/\d+/gu)?.map(Number))
  const rows = (citations || []).filter(row => numbers.has(row.n))
  const evidence = rows.length ? citationImages(rows, apiBase) : records
  const known = pathsNamed(evidence, name)
  const sources = rows.filter(row => row.kind !== 'external' && row.source_id)
    .map(row => '/api/v1/sources/' + encodeURIComponent(row.source_id) + '/assets/')
  const paths = []
  for (const anchor of anchors) {
    const url = new URL(anchor, apiBase)
    if (rows.length && !sources.some(root => url.pathname.startsWith(root))) continue
    const directory = url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1)
    const path = directory + encodeURIComponent(name)
    const editions = evidence.get(decodeURIComponent(path))
    if (known.length && !editions) continue
    const publication = url.searchParams.get('publication')
    if (editions && !editions.has(publication) && !(editions.size === 1 && editions.has(null))) continue
    if (!editions && rows.length) {
      const root = sources.find(root => url.pathname.startsWith(root))
      const editionsInSource = new Set()
      for (const [key, cited] of evidence) {
        if (key.startsWith(decodeURIComponent(root))) {
          for (const id of cited.keys()) if (id !== null) editionsInSource.add(id)
        }
      }
      if (editionsInSource.size && !editionsInSource.has(publication)) continue
    }
    paths.push(path + url.search)
  }
  const distinct = [...new Set(anchors.size ? paths : known)]
  return distinct.length === 1 && !new URL(distinct[0], apiBase).search ? [] : distinct
}

function imageSpans(body, apiBase, sourceIds, citations) {
  const nodes = spans(body)
  if (!nodes.length) return []
  const records = citationImages(citations, apiBase)
  const addresses = new Map()
  for (const span of nodes.filter(node => node.prose === 'address')) {
    const path = candidates(span.url, apiBase, [])[0]
    if (!path || (sourceIds?.length && !sourceIds.some(id =>
      path.startsWith('/api/v1/sources/' + encodeURIComponent(id) + '/assets/')))) continue
    addresses.set(span, path)
    recordPath(records, path, apiBase)
  }
  const anchors = new Set()
  const images = []
  for (const span of nodes) {
    if (span.prose === 'sibling') {
      const paths = siblingPaths(span, body, anchors, citations, records, apiBase)
      if (paths.length === 1) images.push({ ...span, path: paths[0] })
      continue
    }
    if (span.prose === 'address' && !addresses.has(span)) {
      anchors.clear()
      continue
    }
    const note = span.link && annotation.exec(body.slice(span.end))
    const href = note ? note[1] || note[2] : span.url
    const name = abbreviatedName(href) ||
      (/^https?:\/\/example\.invalid\/?$/iu.test(href) ? abbreviatedName(span.alt) : '')
    const direct = candidates(href, apiBase, sourceIds)
    if (span.link && !note && !name && !direct.length && !relativeAsset.test(href)) continue
    const matches = []
    if (name) {
      matches.push(...pathsNamed(records, name))
    } else {
      for (const path of direct) {
        const url = new URL(path, apiBase)
        const editions = records.get(decodeURIComponent(url.pathname))
        if (!url.search) matches.push(...preferredPaths(editions))
        else if (editions?.has(url.searchParams.get('publication')) || editions?.has(null)) matches.push(path)
      }
    }
    const resolved = [...new Set(matches.length ? matches : direct)]
    for (const path of resolved) anchors.add(path)
    images.push({ ...span, end: span.end + (note ? note[0].length : 0),
      ambiguous: resolved.length > 1, path: resolved.length === 1 ? resolved[0] : undefined })
  }
  return images
}

// Keep each authenticated image between the adjacent Markdown blocks. The client sees only a DSH attachment.
export async function answerBlocks(body, { apiBase, sourceIds, readImage, citations }, attachments, signal) {
  const text = value => ({ type: 'text', text: value })
  if (!body.includes('[') && !/<(?:img\b|https?:)|实际地址见知识库资源|同目录/iu.test(body)) return [text(body)]
  const images = imageSpans(body, apiBase, sourceIds, citations)
  const blocks = []
  const cache = new Map()
  let offset = 0
  let pending = ''
  for (const [index, span] of images.entries()) {
    pending += body.slice(offset, span.start)
    offset = span.end
    let attachment
    let reason = span.ambiguous ? '多个引用包含同名插图，无法确定原图' : '找不到对应的知识库图片'
    const path = span.path
    if (span.prose && cache.has(path)) continue
    if (path) {
      signal?.throwIfAborted()
      if (!cache.has(path)) {
        try {
          const { bytes, mediaType } = await readImage(path, signal)
          if (!raster.has(mediaType) || !bytes.byteLength || bytes.byteLength > attachments.imageLimits.maxImageBytes) {
            throw new Error('图片格式或大小超出限制')
          }
          const ref = await attachments.saveImage({ data: bytes, mediaType, name: span.alt.slice(0, 160) })
          cache.set(path, { ref })
        } catch (error) {
          signal?.throwIfAborted()
          const message = error.status === 403 ? '当前账号无权查看图片'
            : error.status === 401 ? '请重新登录 AIM'
            : error.status === 404 ? '原文图片不存在' : '图片读取失败'
          cache.set(path, { message })
        }
      }
      const result = cache.get(path)
      attachment = result.ref
      if (result.message) reason = result.message
    }
    if (attachment) {
      if (pending || !blocks.length) blocks.push(text(pending))
      blocks.push({ type: 'image', attachment })
      const nearby = body.slice(Math.max(images[index - 1]?.end || 0, span.start - 160), span.start)
        + body.slice(span.end, Math.min(images[index + 1]?.start ?? body.length, span.end + 160))
      pending = span.alt === '文档插图' || nearby.includes(span.alt) ? '' : '\n\n' + inlineText(span.alt) + '\n\n'
    } else {
      pending += '【' + inlineText(span.alt) + '：' + reason + '】'
    }
  }
  pending += body.slice(offset)
  if (pending || !blocks.length) blocks.push(text(pending))
  return blocks
}
