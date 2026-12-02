import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const archive = await realpath(process.argv[2] || `${manifest.name}-${manifest.version}.tgz`)
const root = await mkdtemp(join(process.env.AIM_QA_TEST_ROOT || tmpdir(), 'aim-web-host-'))
const home = join(root, 'home')
const profile = join(home, 'profiles', 'web')
const patch = join(root, 'fixture.yml')
const report = join(root, 'result.json')
const fixture = join(profile, 'aim-check.mjs')
const cli = process.env.DSH_BIN || (process.platform === 'win32' ? 'dsh.cmd' : 'dsh')
const portProbe = createServer()
await new Promise((resolve, reject) => portProbe.once('error', reject).listen(0, '127.0.0.1', resolve))
const port = portProbe.address().port
await new Promise(resolve => portProbe.close(resolve))
const env = { ...process.env, DSH_HOME: home, DSH_AGENTS_HOME: join(root, 'agents'),
  DSH_TELEMETRY_DISABLED: '1', AIM_QA_CHECK_PORT: String(port), AIM_QA_CHECK_REPORT: report }

async function run(args, timeout = 150_000) {
  const vars = { ...env, AIM_CHECK_CLI: cli }
  args.forEach((arg, index) => { vars['AIM_CHECK_ARG_' + index] = arg })
  const win = process.platform === 'win32'
  const command = ['"%AIM_CHECK_CLI%"', ...args.map((_, i) => '"%AIM_CHECK_ARG_' + i + '%"')].join(' ')
  const child = spawn(win ? process.env.ComSpec : cli, win ? ['/d', '/v:off', '/s', '/c', '"' + command + '"'] : args,
    { cwd: root, env: vars, windowsHide: true, windowsVerbatimArguments: win, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  const collect = data => { log = (log + data).slice(-12000) }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)
  const status = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('DSH 验证超时 · ' + root)) }, timeout)
    child.once('error', err => { clearTimeout(timer); reject(err) })
    child.once('close', code => { clearTimeout(timer); resolve(code) })
  })
  if (status !== 0) {
    const outcome = await readFile(vars.AIM_QA_CHECK_REPORT, 'utf8').catch(() => '')
    throw new Error((outcome || log).replace(/([?&]token=)[^\s]+/gu, '$1[redacted]'))
  }
  return log
}
console.log('Isolated DSH profile:', root)
assert.equal((await run(['--version'])).trim(), '0.2.2-rc.5')
await run(['plugin', '--profile', 'web', 'add', archive])
await mkdir(profile, { recursive: true })
await copyFile(new URL('./host-fixture.mjs', import.meta.url), fixture)
await writeFile(patch, [
  '- id: hmr', '  disabled: true', '- id: session-title-llm', '  disabled: true',
  '- id: dsh-aim-qa', '  config:', '    baseUrl: http://127.0.0.1:' + port, '    name: Fixture',
  '- insert:', '    - name: ' + JSON.stringify(pathToFileURL(fixture).href), '',
].join('\n'))
await run(['--profile', 'web', '--patch', patch, '--no-open', '--port', '0'])
const result = JSON.parse(await readFile(report, 'utf8'))
assert.equal(result.ok, true, result.error)
env.AIM_QA_CHECK_REOPEN = '1'
env.AIM_QA_CHECK_REPORT = join(root, 'reopen.json')
await run(['--profile', 'web', '--patch', patch, '--no-open', '--port', '0'])
const replay = JSON.parse(await readFile(env.AIM_QA_CHECK_REPORT, 'utf8'))
assert.equal(replay.ok, true, replay.error)
assert.equal(replay.freshHostColdRead, true)
console.log(JSON.stringify({ ...result, freshHostColdRead: true }))
