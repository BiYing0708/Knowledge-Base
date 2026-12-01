import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

if (!process.argv[2] || process.argv.slice(3).some(option => option !== '--live')) {
  throw new Error('Usage: node scripts/check-host.mjs <plugin.tgz> [--live]')
}
const live = process.argv.includes('--live')
if (live && !process.env.AIM_QA_TOKEN) throw new Error('--live requires AIM_QA_TOKEN for the target AIM service')
const archive = await realpath(process.argv[2])
const temporaryRoot = await realpath(tmpdir())
const root = await mkdtemp(join(temporaryRoot, 'aim-qa-host-'))
const profile = join(root, 'home', 'profiles', 'web')
const patch = join(root, 'check.yml')
const fixture = join(profile, 'qa-check.mjs')
const report = join(root, 'result.json')
const cli = process.env.DSH_BIN || (process.platform === 'win32' ? 'dsh.cmd' : 'dsh')
const env = {
  ...process.env, DSH_HOME: join(root, 'home'), DSH_AGENTS_HOME: join(root, 'agents'),
  DSH_TELEMETRY_DISABLED: '1', AIM_QA_CHECK_LIVE: live ? '1' : '0', AIM_QA_CHECK_REPORT: report,
}

async function run(args) {
  // On Windows cmd shims require cmd.exe. Pass each argument as an environment
  // value; the command text itself contains only fixed, quoted variable names.
  const vars = { ...env, AIM_QA_CHECK_BIN: cli }
  args.forEach((arg, index) => { vars['AIM_QA_CHECK_ARG_' + index] = arg })
  const command = ['"%AIM_QA_CHECK_BIN%"', ...args.map((_, index) => '"%AIM_QA_CHECK_ARG_' + index + '%"')].join(' ')
  const win = process.platform === 'win32'
  const child = spawn(win ? process.env.ComSpec || 'cmd.exe' : cli,
    win ? ['/d', '/v:off', '/s', '/c', '"' + command + '"'] : args, {
      cwd: root, env: vars, windowsHide: true, windowsVerbatimArguments: win, stdio: ['ignore', 'pipe', 'pipe'],
    })
  let log = ''
  const collect = chunk => { log = (log + chunk).slice(-12000) }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)
  const status = await new Promise((resolveStatus, reject) => {
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Timed out running Harness')) }, 120000)
    child.on('error', error => { clearTimeout(timeout); reject(error) })
    child.on('close', code => { clearTimeout(timeout); resolveStatus(code) })
  })
  if (status !== 0) throw new Error(log.replace(/([?&]token=)[^\s]+/gu, '$1[redacted]') || 'Harness failed: ' + status)
  return log
}

try {
  assert.equal((await run(['--version'])).trim(), '0.2.2-rc.5')
  await run(['plugin', '--profile', 'web', 'add', archive])
  await copyFile(new URL('./host-fixture.mjs', import.meta.url), fixture)
  await writeFile(patch, [
    '- id: hmr', '  disabled: true', '- id: session-title-llm', '  disabled: true',
    '- insert:', '    - name: ' + JSON.stringify(pathToFileURL(fixture).href), '',
  ].join('\n'))
  try {
    await run(['--profile', 'web', '--patch', patch, '--no-open', '--port', '0'])
  } catch (error) {
    const detail = await readFile(report, 'utf8').catch(() => '')
    throw new Error([error.message, detail].filter(Boolean).join('\n'))
  }
  const result = JSON.parse(await readFile(report, 'utf8'))
  assert.equal(result.ok, true, result.error)
  console.log(JSON.stringify(result))
} finally {
  if (dirname(resolve(root)) !== temporaryRoot) throw new Error('Unexpected test directory')
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
