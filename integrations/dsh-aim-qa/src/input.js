export function parseQuestion(input) {
  let rest = input.trim()
  const options = { sourceIds: [], webEnabled: false }
  while (rest.startsWith('--')) {
    const [flag] = rest.split(/\s+/u)
    rest = rest.slice(flag.length).trimStart()
    if (flag === '--') break
    if (flag === '--web') {
      options.webEnabled = true
      continue
    }
    if (flag !== '--agent' && flag !== '--source') throw new Error('未知选项 ' + flag + '。输入 /aim --help 查看用法。')
    const [value] = rest.split(/\s+/u)
    if (!value || value.startsWith('--')) throw new Error(flag + ' 需要一个 ID。')
    if (flag === '--agent') options.agentId = value
    else if (!options.sourceIds.includes(value)) options.sourceIds.push(value)
    rest = rest.slice(value.length).trimStart()
  }
  if (!rest) throw new Error('请输入想问 AIM 的问题。')
  if (Array.from(rest).length > 4000) throw new Error('AIM 单次提问最多支持 4000 个字符。')
  if (options.sourceIds.length > 8) throw new Error('每次最多选择 8 个知识库来源。')
  return { ...options, query: rest }
}
