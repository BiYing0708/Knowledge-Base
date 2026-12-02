import { fromMarkdown } from 'mdast-util-from-markdown'

const raster = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const aimPath = /^\/api\/v1\/sources\/[^/]+\/assets\/([^/]+\.assets\/images\/.+)$/u

function assetKey(value, origin) {
  try {
    if (value.startsWith('//')) return
    const root = new URL(origin)
    const url = new URL(value, root.href.replace(/\/?$/u, '/'))
    if (url.origin !== root.origin || url.username || url.password) return
    const prefix = root.pathname.replace(/\/$/u, '')
    let path = url.pathname
    if (prefix && path.startsWith(prefix + '/')) path = path.slice(prefix.length)
    const decoded = path.split('/').map(decodeURIComponent)
    if (decoded.some(part => part.includes('/') || part.includes('\\'))) return
    path = decoded.join('/')
    const match = aimPath.exec(path)
    if (match) return { path, relative: match[1], query: url.searchParams.toString() }
    if (!value.startsWith('/') && !/^[a-z][a-z\d+.-]*:/iu.test(value) && /^[^/]+\.assets\/images\/.+$/u.test(path.slice(1))) {
      return { relative: path.slice(1), query: url.searchParams.toString() }
    }
  } catch { /* A malformed destination has no matching AIM evidence. */ }
}

function imageSpans(body) {
  const nodes = []
  const definitions = new Map()
  function visit(node, parent) {
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url)
    if (node.type === 'image' || node.type === 'imageReference') {
      nodes.push(parent?.children.length === 1 && ['link', 'linkReference'].includes(parent.type)
        ? { ...node, position: parent.position } : node)
    }
    if (node.type === 'html') {
      // MinerU can also place standalone img elements inside HTML table cells.
      for (const tag of node.value.matchAll(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/giu)) {
        const attributes = new Map()
        for (const field of tag[0].matchAll(/\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gu)) {
          attributes.set(field[1].toLowerCase(), (field[2] ?? field[3] ?? field[4]).replaceAll('&amp;', '&'))
        }
        const start = node.position.start.offset + tag.index
        nodes.push({ url: attributes.get('src'), alt: attributes.get('alt'),
          position: { start: { offset: start }, end: { offset: start + tag[0].length } } })
      }
    }
    for (const child of node.children || []) visit(child, node)
  }
  visit(fromMarkdown(body))
  return nodes.map(node => ({
    start: node.position.start.offset, end: node.position.end.offset,
    url: node.url ?? definitions.get(node.identifier), alt: node.alt || '文档插图',
  }))
}

async function storeImage(access, url, attachments, alt, signal) {
  const timeout = AbortSignal.timeout(15000)
  const response = await access.read(url, signal ? AbortSignal.any([signal, timeout]) : timeout)
  const mediaType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const limit = attachments.imageLimits.maxImageBytes
  if (!raster.has(mediaType) || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw new Error('图片格式或大小超出 DSH 限制')
  }
  let bytes = 0
  const chunks = []
  for await (const chunk of response.body) {
    bytes += chunk.byteLength
    if (bytes > limit) throw new Error('图片过大')
    chunks.push(chunk)
  }
  return attachments.saveImage({ data: Buffer.concat(chunks, bytes), mediaType, name: alt.slice(0, 160) })
}

export async function answerBlocks(body, access, attachments, signal) {
  const text = value => ({ type: 'text', text: value })
  if (!body.includes('![') && !/<img\b/iu.test(body)) return [text(body)]
  const records = access.urls.map(url => ({ url, key: assetKey(url, access.origin) })).filter(row => row.key?.path)
  const blocks = []
  const loaded = new Map()
  let start = 0
  let pending = ''
  for (const span of imageSpans(body)) {
    const key = span.url && assetKey(span.url, access.origin)
    if (!key) continue
    pending += body.slice(start, span.start)
    start = span.end
    const matches = records.filter(row => (key.path ? row.key.path === key.path : row.key.relative === key.relative)
      && (!key.query || key.query === row.key.query))
    if (matches.length === 1) {
      const url = matches[0].url
      if (!loaded.has(url)) {
        try {
          loaded.set(url, await storeImage(access, url, attachments, span.alt, signal))
        } catch {
          signal?.throwIfAborted()
          loaded.set(url, null)
        }
      }
      const attachment = loaded.get(url)
      if (attachment) {
        // The first block settles the same index as streamed Markdown, even for a leading image.
        if (pending || !blocks.length) blocks.push(text(pending))
        blocks.push({ type: 'image', attachment })
        pending = ''
        continue
      }
    }
    pending += '【' + span.alt + '：插图暂不可用】'
  }
  pending += body.slice(start)
  if (pending || !blocks.length) blocks.push(text(pending))
  return blocks
}
