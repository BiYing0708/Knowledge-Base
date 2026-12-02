import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createAimClient } from './client.js'

export function defaultProfile() {
  if (process.env.AIM_QA_PROFILE) return process.env.AIM_QA_PROFILE
  const root = process.platform === 'win32' ? process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
    : process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support')
    : process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(root, 'AIM', 'dsh-qa.json')
}

export async function connect({ path = defaultProfile(), base = process.env.AIM_QA_BASE_URL,
  bearer = process.env.AIM_QA_TOKEN, fetchImpl } = {}) {
  if (bearer) return createAimClient({ baseUrl: base, token: bearer, fetchImpl })
  let file
  try {
    file = JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('AIM 本机问答连接文件无法读取，请检查后端。')
  }
  if (file?.version === 1 && (!base || new URL(base).href === new URL(file.baseUrl).href)) {
    const url = new URL(file.baseUrl)
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
        !file.credential?.startsWith('aim_qa_local.')) throw new Error('AIM 本机连接文件无效。')
    const refreshToken = async () => {
      const current = JSON.parse(await readFile(path, 'utf8'))
      if (current.version !== 1 || current.baseUrl !== file.baseUrl ||
          !current.credential?.startsWith('aim_qa_local.')) throw new Error('本机 AIM 连接已更改，请重新提问。')
      return current.credential
    }
    return createAimClient({ baseUrl: url.href, token: file.credential, fetchImpl, refreshToken })
  }
  throw new Error('未找到本机 AIM 问答连接。请启动 0.2.0 配套后端并在 AIM 网页完成首次登录。远程部署请配置 AIM_QA_BASE_URL 和 AIM_QA_TOKEN。')
}
