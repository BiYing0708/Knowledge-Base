// DSH's browser module loader supplies the same React instance as its chat renderer.
window.__ModuleLoader__.load({
  id: 'dsh-aim-qa',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const dataKey = 'dsh-aim-qa/citations'
    const line = '1px solid color-mix(in srgb, currentColor 14%, transparent)'
    const chip = { font: 'inherit', fontSize: 12, color: 'inherit', cursor: 'pointer',
      background: 'color-mix(in srgb, currentColor 6%, transparent)', border: 0, borderRadius: 6, padding: '3px 8px' }
    const label = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }
    const clean = s => typeof s === 'string' ? s.trim() : ''

    function externalUrl(value) {
      try {
        const url = new URL(value)
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href
      } catch { /* No external link for malformed URLs. */ }
    }

    function grouped(rows) {
      const seen = new Set()
      const internal = [], external = []
      for (const row of rows) {
        const web = row.kind === 'external'
        const url = web && externalUrl(row.url)
        if (web && !url) continue
        const key = web ? url : JSON.stringify([row.n, row.source_id, row.chunk_id])
        if (seen.has(key)) continue
        seen.add(key)
        const event = row.event_refs?.find(ref => clean(ref.title))
        const title = web ? clean(row.title) || new URL(url).hostname :
          clean(event?.title) || clean(row.heading) || clean(row.filename) || clean(row.source_name) || '知识库来源'
        const body = web ? clean(row.summary) || clean(row.snippet) :
          clean(event?.content) || clean(row.snippet)
        const meta = (web ? [row.source, new URL(url).hostname] : [row.source_name, row.heading])
          .map(clean).filter((v, i, items) => v && v !== title && items.indexOf(v) === i).join(' · ')
        const item = { key, number: row.n, title, body, meta, url,
          original: clean(row.original_text), excerpt: clean(row.snippet) }
        if (web) external.push(item)
        else internal.push(item)
      }
      return { internal, external }
    }

    function SummaryText({ text }) {
      const ref = React.useRef(null)
      const [expanded, setExpanded] = React.useState(false)
      const [overflow, setOverflow] = React.useState(false)
      React.useLayoutEffect(() => {
        const el = ref.current
        if (!el || expanded) return
        const measure = () => setOverflow(el.scrollHeight > el.clientHeight + 1)
        measure()
        if (typeof ResizeObserver !== 'function') return
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        return () => observer.disconnect()
      }, [text, expanded])
      return h('div', null,
        h('div', { ref, style: { fontSize: 12, lineHeight: 1.65, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
          ...(expanded ? {} : { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }) } }, text),
        (overflow || expanded) && h('button', { type: 'button', style: chip, 'aria-expanded': expanded,
          onClick: () => setExpanded(!expanded) }, expanded ? '收起' : '展开'))
    }

    function SourceCard({ item, index }) {
      const [open, setOpen] = React.useState(false)
      const passage = item.original || item.excerpt
      const originalLabel = item.original || item.url ? '原文' : '原文摘录'
      return h('article', { style: { borderTop: line, padding: '10px 4px', display: 'grid',
        gridTemplateColumns: '24px minmax(0,1fr)', gap: 6 } },
      h('span', { style: { ...chip, textAlign: 'center', alignSelf: 'start', borderRadius: 12, padding: '2px 3px', cursor: 'default' } },
        Number.isSafeInteger(item.number) && item.number > 0 ? item.number : index + 1),
      h('div', null,
        h('div', { style: label }, h('strong', { style: { fontSize: 13 } }, item.title),
          item.url ? h('a', { href: item.url, target: '_blank', rel: 'noopener noreferrer', style: chip }, '↗ 原文') :
            passage && h('button', { type: 'button', style: chip, 'aria-expanded': open,
              onClick: () => setOpen(!open) }, open ? '关闭原文' : originalLabel)),
        item.meta && h('div', { style: { fontSize: 11, opacity: 0.72, margin: '3px 0' } }, item.meta),
        item.body && h(SummaryText, { text: item.body }),
        open && h('blockquote', { style: { margin: '8px 0 0', padding: '6px 10px', borderLeft: line,
          whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 360, overflowY: 'auto' } }, passage)))
    }

    function group(title, items) {
      return items.length ? h('section', { 'aria-label': title, style: { borderTop: line, padding: '8px 12px' } },
        h('div', { style: label }, h('strong', null, title), h('span', null, items.length)),
        items.map((item, index) => h(SourceCard, { key: item.key, item, index }))) : null
    }

    function Sources({ turn }) {
      const store = turn.data.source(dataKey)
      const rows = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
      const [open, setOpen] = React.useState(false)
      const { internal, external } = React.useMemo(() => grouped(rows || []), [rows])
      const count = internal.length + external.length
      if (!count) return null
      return h('div', { style: { width: '100%', margin: '6px 0', fontSize: 12 } },
        h('button', { type: 'button', style: chip, 'aria-expanded': open,
          onClick: () => setOpen(!open) }, '引用 ' + count + (open ? ' ⌃' : ' ⌄')),
        open && h('section', { 'aria-label': '引用来源', style: { border: line, borderRadius: 10, marginTop: 6 } },
          h('header', { style: { ...label, padding: '8px 12px' } }, h('strong', null, '引用来源'), count),
          group('内部来源', internal), group('外部来源', external)))
    }

    function CommandResult({ node }) {
      const outcome = node.outcome
      if (!outcome?.text) return null
      return h('div', { role: outcome.kind === 'error' ? 'alert' : 'status',
        style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, outcome.text)
    }

    return {
      inject: ['slots', 'uiConversation'],
      apply(ctx) {
        ctx.uiConversation.events.register({
          kind: dataKey,
          match: { [dataKey]: e => ({ id: String(e.data.turn), role: 'start' }) },
          start: (_ctx, match) => match.event.data,
          update: (_ctx, match) => match.event.data,
          buildLocationData: ({ state }, scope, previous) => {
            if (scope !== 'turn' || !state) return null
            return previous?.value === state.citations ? previous :
              { kind: 'turn', turn: state.turn, key: dataKey, value: state.citations }
          },
        })
        ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
          name: 'conversation.chat.commandview', key: 'aim',
        }, CommandResult))
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail', id: 'dsh-aim-qa.sources', order: 10,
        }, Sources))
      },
    }
  },
})
