import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Validate package identity for both local builds and stable releases. */
export function validatePackage(manifest) {
  if (manifest.name !== '@zleap-ai/dsh-sag') throw new Error('Unexpected npm package name')
  if (manifest.repository?.url !== 'git+https://github.com/Zleap-AI/SAG.git'
    || manifest.repository?.directory !== 'integrations/dsh-sag/packages/dsh-sag') {
    throw new Error('Plugin repository metadata must identify its SAG source directory')
  }
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u.test(manifest.version)) {
    throw new Error('Unexpected npm package version')
  }
  return manifest.version
}

/** Keep the stable npm workflow gated independently of local preview checks. */
export function validateRelease(tag, manifest) {
  const version = validatePackage(manifest)
  if (!/^\d+\.\d+\.\d+$/u.test(version)) {
    throw new Error('This workflow publishes stable plugin versions only')
  }
  const expected = `dsh-sag-v${version}`
  if (tag !== expected) throw new Error(`Plugin release tag must be ${expected}`)
  return version
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = JSON.parse(await readFile(new URL('../packages/dsh-sag/package.json', import.meta.url), 'utf8'))
  if (process.argv[2] === '--check-package') {
    console.log(`Validated plugin package ${validatePackage(manifest)}`)
  } else {
    const tag = process.argv[2] ?? `dsh-sag-v${manifest.version}`
    console.log(`Validated ${tag} (${validateRelease(tag, manifest)})`)
  }
}
