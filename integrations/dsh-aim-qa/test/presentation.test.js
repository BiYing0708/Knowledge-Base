import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { answerBlocks, makeActivity, prepareCitations } from '../src/presentation.js'

const apiBase = 'https://aim.example.org/research'
const attachments = { imageLimits: { maxImageBytes: 1000 }, saveImage: async ({ name, mediaType }) => ({ name, mediaType }) }
const image = () => ({ bytes: Uint8Array.of(1), mediaType: 'image/png' })

test('native attachments stay between paragraphs, reuse downloads and preserve publication', async () => {
  const href = '/api/v1/sources/notes/assets/guide.assets/images/fig.png?publication=edition'
  const urls = []
  const result = await answerBlocks('开头\n\n![结构](figure)\n\n中间\n\n![结构](figure)\n\n结尾'.replaceAll('(figure)', '(' + href + ')'),
    { apiBase, sourceIds: [], readImage(url) { urls.push(url); return image() } }, attachments)
  assert.deepEqual(result.map(block => block.type), ['text', 'image', 'text', 'image', 'text'])
  assert.equal(result[1].attachment.name, '结构')
  assert.deepEqual(result.filter(block => block.type === 'text').map(block => block.text),
    ['开头\n\n', '\n\n结构\n\n\n\n中间\n\n', '\n\n结构\n\n\n\n结尾'])
  assert.deepEqual(urls, [href])
})

test('relative images use their cited publication and cannot adopt another source or newer edition', async () => {
  const canonical = '/api/v1/sources/s2/assets/guide.assets/images/%E5%9B%BE.png?publication=v3'
  const citations = [
    { source_id: 's1', original_text: '![](' + canonical.replace('v3', 'wrong') + ')' },
    { source_id: 's2', original_text: '![](' + canonical + ')' },
  ]
  const urls = []
  const options = { apiBase, citations, sourceIds: ['s1', 's2'], readImage(url) {
    urls.push(url)
    throw Object.assign(new Error(), { status: 404 })
  } }
  const failed = await answerBlocks('![流程图](guide.assets/images/图.png)', options, attachments)
  assert.deepEqual(urls, [canonical])
  assert.equal(failed[0].text, '【流程图：原文图片不存在】')
  citations.push({ source_id: 's1', original_text: '![](' + canonical.replace('/s2/', '/s1/') + ')' })
  const ambiguous = await answerBlocks('![流程图](guide.assets/images/图.png)', options, attachments)
  assert.match(ambiguous[0].text, /无法确定原图/u)
  assert.deepEqual(urls, [canonical])
})

test('relative references use the matching citation source and skip fenced examples', async () => {
  const urls = []
  const result = await answerBlocks('![总览][fig]\n\n[fig]: ./手册.assets/images/流程图.png?publication=p2\n\n~~~\n![未执行](other.assets/images/example.png)\n~~~',
    { apiBase, sourceIds: ['A', 'B', 'B'],
      citations: [{ source_id: 'B', snippet: '![图](./手册.assets/images/流程图.png?publication=p2)' }], readImage(url) {
      urls.push(url)
      return image()
    } }, attachments)
  assert.deepEqual(urls.map(decodeURI), ['/api/v1/sources/B/assets/手册.assets/images/流程图.png?publication=p2'])
  assert.equal(result[1].attachment.name, '总览')
  assert.match(result[2].text, /未执行/u)
})

test('unsafe paths and off-origin URLs never reach the authenticated fetch', async () => {
  const bad = ['https://outside.example/api/v1/sources/s/assets/a.assets/images/i.png',
    '//outside.example/img.png', 'foo.assets/images/%2E%2E/x.png', 'foo.assets/images/%2Fprivate',
    'foo.assets/images/img.png?token=no', 'https://user:password@aim.example.org/api/v1/sources/s/assets/a.assets/images/i.png']
  for (const url of bad) {
    let count = 0
    const result = await answerBlocks('![示例](' + url + ')', { apiBase, sourceIds: ['s'],
      readImage() { count++; return image() } }, attachments)
    assert.equal(count, 0, url)
    assert.equal(result[0].text, '【示例：找不到对应的知识库图片】')
  }
})

test('html img and wrapped markdown images resolve without leaking paths to the chat', async () => {
  const path = '/api/v1/sources/s/assets/A.assets/images/figure.png'
  const body = '[![截图](' + path + ')](' + path + ')\n\n<img src="' + apiBase + path + '" alt="原图">'
  const result = await answerBlocks(body, { apiBase, sourceIds: [], readImage: image }, attachments)
  assert.equal(result.filter(item => item.type === 'image').length, 2)
  assert.doesNotMatch(result.map(item => item.text).join(''), /sources\/s/)
})

test('citation original lookup is deduplicated, preserves numbers, and keeps excerpts after failure', async () => {
  const item = { n: 17, source_id: 's', chunk_id: 'i', heading: '甲', snippet: '片段', token: 'no' }
  const anonymous = { ...item, n: 9, chunk_id: 'not-found' }
  const ids = []
  const rows = await prepareCitations([item, { ...item, n: 3 }, anonymous,
    { n: 8, kind: 'external', url: 'https://example.org/doc' }], async (_source, id) => {
    ids.push(id)
    if (id === 'not-found') throw new Error()
    return { content: '完整正文' }
  })
  assert.deepEqual(ids, ['i', 'not-found'])
  assert.deepEqual(rows.map(row => row.n), [17, 3, 9, 8])
  assert.equal(rows[1].original_text, '完整正文')
  assert.equal(rows[2].original_text, undefined)
  assert.equal(rows[2].snippet, '片段')
  assert.equal(rows[0].token, undefined)
})

test('only public phases and bounded tool metadata enter the sidecar', () => {
  const activity = (type, payload) => makeActivity({ type, turn: 1, payload })
  assert.equal(activity('message.delta', { delta: '文字' }), null)
  const model = activity('message.completed', { message: { role: 'assistant' }, duration_ms: 1300, has_tool_calls: true })
  assert.match(model.label, /思考/)
  assert.equal(model.ms, 1300)
  const tool = activity('tool.started', { tool_call_id: 'a', label: '检索', name: 'search',
    arguments: { query: '表格', password: 'SECRET' } })
  assert.equal(tool.args, '表格')
  assert.doesNotMatch(JSON.stringify(tool), /SECRET/)
  assert.equal(activity('tool.completed', { tool_call_id: 'a', details: { count: 2 } }).summary, '结果数 2')
  assert.deepEqual(activity('run.cancelled', {}), { kind: 'terminal', status: 'cancelled' })
})

async function mountBrowserWidgets(t) {
  const webRequire = createRequire(new URL('../../../apps/web/package.json', import.meta.url))
  const { JSDOM } = webRequire('jsdom')
  const dom = new JSDOM('<main></main>', { url: 'http://localhost/desktop/', pretendToBeVisual: true })
  const { window } = dom
  const { document } = window
  globalThis.window = window
  globalThis.document = document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const React = webRequire('react')
  const { createRoot } = webRequire('react-dom/client')
  const root = createRoot(document.querySelector('main'))
  t.after(async () => {
    await React.act(() => root.unmount())
    dom.window.close()
    delete globalThis.window
    delete globalThis.document
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.__DSH_TRANSPORT__
  })
  let plugin
  window.__ModuleLoader__ = { load(module) {
    assert.equal(module.id, 'dsh-aim-qa')
    plugin = module.factory(webRequire)
  } }
  await import('../src/ui.js?test=' + encodeURIComponent(t.name))
  const widgets = {}
  plugin.apply({
    uiConversation: { events: { register() {} } },
    slots: { inject(_name, register) { register() }, register(slot, view) { widgets[slot.name + '/' + (slot.key || slot.id)] = view } },
  })
  const render = (key, props) => React.act(async () => { root.render(React.createElement(widgets[key], props)) })
  return { render, React, document }
}

test('blank composer shows live and restored AIM results before the first question', async t => {
  const { render, document } = await mountBrowserWidgets(t)
  const session = { blank: true, running: false, promptAttempted: false }
  const activeTargets = new Set()
  const entries = new Map()
  const show = () => render('conversation.input.dock/dsh-aim-qa.command', {
    session, useConversation: select => select({ activeTargets }),
    useChat: select => select({ order: [...entries.keys()], nodes: entries }),
  })
  const command = (name, outcome) => ({ kind: 'command', data: { name, args: ' --status', outcome } })
  const content = () => document.querySelector('main').textContent
  entries.set('other', command('other', { kind: 'success', text: 'other result' }))
  await show()
  assert.equal(content(), '')
  entries.set('first', command('aim', null))
  await show()
  assert.match(document.querySelector('[role=status]').textContent, /正在检查/u)
  entries.set('first', command('aim', { kind: 'success', text: 'AIM 已连接 · A · B' }))
  await show()
  assert.equal(content(), 'AIM 已连接 · A · B')
  entries.set('retry', command('aim', { kind: 'error', text: '登录已过期' }))
  await show()
  assert.equal(document.querySelector('[role=alert]').textContent, '登录已过期')
  assert.equal(content(), '登录已过期')
  activeTargets.add('chat')
  await show()
  assert.equal(content(), '')
  activeTargets.clear()
  session.blank = false
  await show()
  assert.equal(content(), '')
  // Opening a saved, command-only session can begin with a settled projection.
  session.blank = true
  await show()
  assert.equal(content(), '登录已过期')
  entries.clear()
  await show()
  assert.equal(content(), '')
})

test('browser client module hides the successful command and offers accessible citation cards and activities', async t => {
  const { render, React, document } = await mountBrowserWidgets(t)
  const click = label => React.act(() => {
    const element = Array.from(document.querySelectorAll('button,summary')).find(node => node.textContent.startsWith(label))
    assert.ok(element, label)
    element.click()
  })
  const command = node => render('conversation.chat.commandview/aim', { node })
  await command({ outcome: { kind: 'success', text: '' } })
  assert.equal(document.querySelector('main').innerHTML, '')
  await command({ outcome: { kind: 'success', text: '已连接' } })
  assert.equal(document.querySelector('[role=status]').textContent, '已连接')
  await command({ outcome: { kind: 'error', text: '登录已过期' } })
  assert.equal(document.querySelector('[role=alert]').textContent, '登录已过期')
  const internal = { n: 17, source_id: 's', chunk_id: 'i', source_name: '设计手册', snippet: '流程摘录',
    heading: '第 1 章', original_text: '对应段落的完整原文' }
  const citations = [internal, internal,
    { n: 5, kind: 'external', url: 'https://example.org/spec', title: '规范', summary: '发布说明' },
    { n: 9, kind: 'external', url: 'javascript:alert(1)' }]
  const activities = [{ id: 'm', kind: 'model', label: '思考 · 第 1 轮', status: 'done' },
    { id: 't', kind: 'tool', name: 'read', args: '手册', status: 'done', ms: 100, summary: '结果数 2' }]
  const calls = []
  globalThis.__DSH_TRANSPORT__ = { fetch(url, init) {
    calls.push({ url, init })
    if (new URL(url).searchParams.get('sessionId') === 'guest') return new Response(null, { status: 403 })
    return Response.json({ citations, activities })
  } }
  const details = (id, status) => render('conversation.chat.turnTail/dsh-aim-qa.details', { sessionId: id, turn: { turn: 3, status } })
  await details('session/1', 'open')
  assert.equal(calls[0].url, 'http://localhost/desktop/api/dsh-aim-qa/metadata?sessionId=session%2F1&turn=3')
  assert.equal(calls[0].init.credentials, 'same-origin')
  await details('session/1', 'closed')
  assert.equal(calls[0].init.signal.aborted, true)
  assert.equal(document.querySelectorAll('article').length, 0)
  await click('引用 2')
  assert.equal(document.querySelectorAll('article').length, 2)
  assert.match(document.querySelector('[aria-label=内部来源]').textContent, /17.*设计手册.*流程摘录/u)
  await click('原文')
  assert.equal(document.querySelector('blockquote').textContent, internal.original_text)
  assert.equal(document.querySelector('[aria-label=外部来源] a').href, 'https://example.org/spec')
  assert.equal(document.querySelectorAll('a').length, 1)
  await click('引用 2')
  assert.equal(document.querySelectorAll('article').length, 0)
  assert.equal(document.querySelector('details').open, false)
  await click('问答过程 · 1 次工具调用')
  assert.equal(document.querySelector('details').open, true)
  assert.match(document.querySelector('ol').textContent, /思考.*read.*手册.*结果数 2/u)
  await details('guest', 'closed')
  assert.equal(document.querySelector('main').innerHTML, '')
})
