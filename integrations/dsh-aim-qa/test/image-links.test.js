import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerBlocks } from '../src/presentation.js'

const apiBase = 'https://aim.example.org/aim'
const relative = 'manual.assets/images/page_3_image_5.jpg'
const path = '/api/v1/sources/manual/assets/' + relative
const published = path + '?publication=edition-3'
const label = 'page_3_image_5.jpg'
const placeholder = '[' + label + '](https://example.invalid)'
const shortNote = '（知识库返回的相对资源路径名为 `.../' + label + '`，需在原文文档中打开查看）'
const citation = { source_id: 'manual', original_text: '![](' + published + ')',
  snippet: '![](' + relative + ')' }
const attachments = { imageLimits: { maxImageBytes: 500 }, saveImage: async ({ name }) => ({ name }) }

async function render(markdown, citations = [], sourceIds = []) {
  const requests = []
  const blocks = await answerBlocks(markdown, { apiBase, citations, sourceIds, readImage(url) {
    requests.push(url)
    return { bytes: Uint8Array.of(1), mediaType: 'image/jpeg' }
  } }, attachments)
  return { requests, blocks, images: blocks.filter(block => block.type === 'image'),
    text: blocks.filter(block => block.type === 'text').map(block => block.text).join('') }
}

test('ordinary Markdown links and link references render authenticated images in place', async () => {
  const body = ['开始', '[' + label + '](' + apiBase + published + ')', '[参考资料](https://example.org/guide)',
    '[插图][illustration]', '完毕', '[illustration]: ./' + relative].join('\n\n')
  const result = await render(body, [citation], ['manual'])
  assert.deepEqual(result.requests, [published])
  assert.equal(result.images.length, 2)
  assert.equal(result.images[0].attachment, result.images[1].attachment)
  assert.match(result.text, /开始[\s\S]*\[参考资料\]\(https:\/\/example.org\/guide\)[\s\S]*插图[\s\S]*完毕/u)
})

test('original URL annotation replaces a placeholder with or without the closing backtick', async () => {
  for (const closing of ['`）', ')']) {
    const input = '之前\n\n[查看图片](https://example.invalid)（原图链接：`' + published + closing + '\n\n之后'
    const result = await render(input)
    assert.deepEqual(result.requests, [published])
    assert.equal(result.images.length, 1)
    assert.match(result.text, /之前[\s\S]*之后/u)
    assert.doesNotMatch(result.text, /example\.invalid|\/api\/|原图链接/u)
  }
})

test('abbreviated image references use one uniquely cited asset and prefer its exact publication', async () => {
  for (const input of [placeholder + shortNote, placeholder + shortNote.replace('路径名为', '路径为'),
    '[' + label + '](' + label + ')', '[插图](.../' + label + ')',
    placeholder]) {
    const result = await render(input, [citation, { ...citation }], ['manual', 'other'])
    assert.deepEqual(result.requests, [published])
    assert.equal(result.images.length, 1)
    assert.doesNotMatch(result.text, /example\.invalid|相对资源路径|\.\.\.\//u)
  }
  const excerptOnly = await render(placeholder + shortNote,
    [{ source_id: 'manual', snippet: '插图位置：' + relative }])
  assert.deepEqual(excerptOnly.requests, [path])
})

test('missing or ambiguous source, path, or publication never produces a guessed download', async () => {
  const sameName = path.replace('manual.assets/', 'another.assets/')
  const cases = [
    { input: placeholder + shortNote, rows: [], ambiguity: false },
    { input: placeholder + shortNote, rows: [{ ...citation, source_id: 'other', snippet: '' }], ambiguity: false },
    { input: placeholder + shortNote, rows: [citation, { source_id: 'manual', snippet: '![](' + sameName + ')' }], ambiguity: true },
    { input: placeholder + shortNote, rows: [citation, { ...citation, original_text: citation.original_text.replace('edition-3', 'edition-4') }], ambiguity: true },
    { input: '[插图](' + relative + ')', rows: [], ambiguity: true },
  ]
  for (const { input, rows, ambiguity } of cases) {
    const result = await render(input, rows, ['manual', 'other'])
    assert.deepEqual(result.requests, [])
    assert.equal(result.images.length, 0)
    assert.match(result.text, ambiguity ? /无法确定原图/u : /找不到对应的知识库图片/u)
  }
})

test('ordinary web links, fenced examples and off-origin citation filenames do not become images', async () => {
  const external = 'https://outside.example' + published
  const unrelated = '[参考资料](' + external + ')\n\n~~~\n' + placeholder + shortNote + '\n~~~'
  const plain = await render(unrelated, [citation], ['manual'])
  assert.deepEqual(plain.requests, [])
  assert.equal(plain.text, unrelated)
  const result = await render(placeholder + shortNote,
    [{ source_id: 'manual', original_text: '![](' + external + ')' }])
  assert.deepEqual(result.requests, [])
  assert.equal(result.images.length, 0)
})

const directory = '/api/v1/sources/manual/assets/manual.assets/images/'
const form = directory + 'form.png?publication=p1'
const other = directory + 'other.png?publication=p1'
const third = directory + 'third.png?publication=p1'
const resourceLabel = '实际地址见知识库资源：'

test('a nested resource note completes a placeholder and previews subsequent list items in place', async () => {
  const markdown = [
    '- 主图：[form.png](https://example.invalid)（知识库返回的相对资源路径为 `.../form.png`，需在原文文档中打开查看）',
    '  ' + resourceLabel + '\n  `' + form + '` [1]',
    '- 附图：同目录 `other.png` [2]\n- 索引：同目录 `third.png` [16]',
  ].join('\n\n')
  const rows = [1, 2, 16].map(n => ({ n, source_id: 'manual', snippet: '该条目引用手册。' }))
  const { blocks, requests, text } = await render(markdown, rows, ['manual'])
  assert.deepEqual(requests, [form, other, third])
  assert.deepEqual(blocks.map(b => b.type), ['text', 'image', 'text', 'image', 'text', 'image', 'text'])
  assert.match(blocks[0].text, /主图/u)
  assert.match(blocks[2].text, /\[1\][\s\S]*附图/u)
  assert.match(blocks[4].text, /\[2\][\s\S]*索引/u)
  assert.match(blocks[6].text, /\[16\]/u)
  assert.doesNotMatch(text, /example\.invalid|实际地址|\/api\/|同目录|相对资源路径/u)
})

test('resource address notes and same-directory list entries become three distinct pinned previews', async () => {
  for (const address of ['`' + form + '`', form, '<' + apiBase + form + '>', '[原图](' + form + ')',
    '~~~\n' + form + '\n~~~', '\n    ' + form]) {
    const markdown = ['表单样式', '![](' + form.split('?')[0] + ')', resourceLabel + '\n' + address, '[2]',
      '- 示意图（对照用）：同目录 `other.png` [2]', '- 另一张示意图：同目录 `third.png` [16]',
      '- 再次提到：同目录 `other.png` [2]'].join('\n\n')
    const rows = [{ n: 2, source_id: 'manual', snippet: '表单概述' },
      { n: 16, source_id: 'manual', snippet: '附表' }]
    const result = await render(markdown, rows, ['manual'])
    assert.deepEqual(result.requests, [form, other, third], address)
    assert.equal(result.images.length, 3)
    assert.doesNotMatch(result.text, /实际地址|\/api\/|同目录|`|~~~/u)
    assert.match(result.text, /示意图（对照用）[\s\S]*\[2\][\s\S]*另一张示意图[\s\S]*\[16\]/u)
  }
})

test('a standalone prose address can supply the first preview and pinned source', async () => {
  const result = await render(resourceLabel + '\n' + form + '\n\n同目录 `other.png`')
  assert.deepEqual(result.requests, [form, other])
  assert.equal(result.images.length, 2)
  assert.doesNotMatch(result.text, /\/api\/|other\.png/u)
})

test('unresolved sibling references keep their text and cannot initiate a speculative fetch', async () => {
  const ref = '同目录 `third.png` [16]'
  for (const [lead, rows] of [
    ['', []],
    ['![](' + form.split('?')[0] + ')', []],
    ['![](' + form + ')\n\n![](' + form.replace('p1', 'p2') + ')', []],
    ['![](' + form + ')\n\n![](' + form.replace('manual.assets', 'second.assets') + ')', []],
    ['![](' + form + ')', [{ n: 16, source_id: 'other-manual' }]],
    ['![](' + form + ')', [{ n: 16, kind: 'external', url: 'https://example.org/third.png' }]],
    ['![](' + form + ')', [{ n: 16, source_id: 'manual', snippet: '![](' + third.replace('p1', 'p2') + ')' }]],
    ['![](' + form + ')', [{ n: 16, source_id: 'manual', snippet: '![](' + other.replace('p1', 'p2') + ')' }]],
  ]) {
    const result = await render(lead + '\n\n' + ref, rows)
    assert.ok(result.text.includes(ref))
    assert.ok(result.requests.every(path => path.includes('/form.png')))
  }
})

test('a unique published directory still resolves an explicitly named sibling when its citation row is missing', async () => {
  const result = await render('![](' + form + ')\n\n同目录 `third.png` [16]',
    [{ n: 2, source_id: 'manual' }])
  assert.deepEqual(result.requests, [form, third])
  assert.match(result.text, /\[16\]/u)
})

test('numbered internal evidence identifies the correct manual among preceding directories', async () => {
  const appendix = form.replace('/sources/manual/', '/sources/appendix/')
  const result = await render('![](' + form + ')\n\n![](' + appendix + ')\n\n同目录 `third.png` [16]',
    [{ n: 16, source_id: 'manual' }], ['manual', 'appendix'])
  assert.deepEqual(result.requests, [form, appendix, third])
  assert.equal(result.images.length, 3)
})

test('a duplicate resource note in parentheses leaves its citation beside the caption', async () => {
  const result = await render('![表单](' + form + ')（' + resourceLabel + '`' + form + '`）[2]')
  assert.deepEqual(result.requests, [form])
  assert.equal(result.images.length, 1)
  assert.match(result.text, /表单[\s\S]*\[2\]/u)
  assert.doesNotMatch(result.text, /实际地址|\/api\/|[（）]/u)
})

test('example code, external addresses and sibling path components stay literal', async () => {
  const examples = [
    '~~~\n' + resourceLabel + '\n' + form + '\n同目录 `other.png`\n~~~',
    '代码示例\n\n    ' + form, '这里演示 `同目录 other.png`',
    resourceLabel + '\n~~~js\n' + form + '\n~~~',
    resourceLabel + '\n~~~\n' + form + '\n' + other + '\n~~~',
    resourceLabel + '\n`https://outside.example' + form + '`',
    ...['../third.png', '%2e%2e%2fthird.png', '%252e%252e%252fthird.png',
      'child/third.png', 'https://outside.example/third.png', 'third.png?publication=p2'].map(href => '同目录 `' + href + '`'),
  ]
  for (const example of examples) {
    const result = await render('![](' + form + ')\n\n' + example)
    assert.deepEqual(result.requests, [form], example)
    assert.ok(result.text.includes(example), example)
  }
})
