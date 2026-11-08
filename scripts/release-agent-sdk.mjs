#!/usr/bin/env node
// Publishes a built agent connector to apps/web/public/downloads.
//
//   node scripts/release-agent-sdk.mjs --check        verify the downloads are consistent
//   node scripts/release-agent-sdk.mjs <version>      pack, add versioned file, move the alias
//
// Releasing writes heard-agent-sdk-<version>.tgz (never overwritten), copies it over the
// heard-agent-sdk.tgz alias and updates latest.json. Older versions stay downloadable.
// Commit the result and deploy; nothing is uploaded by this script.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const sdk = join(root, 'packages/agent-sdk')
const downloads = join(root, 'apps/web/public/downloads')
const latestPath = join(downloads, 'latest.json')
const alias = join(downloads, 'heard-agent-sdk.tgz')
const versioned = (version) => join(downloads, `heard-agent-sdk-${version}.tgz`)
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const packedVersion = (file) =>
  JSON.parse(execFileSync('tar', ['-xzOf', file, 'package/package.json'], { encoding: 'utf8' }))
    .version

function checkBinaries(file) {
  const pkg = JSON.parse(
    execFileSync('tar', ['-xzOf', file, 'package/package.json'], { encoding: 'utf8' }),
  )
  const files = new Set(
    execFileSync('tar', ['-tzf', file], { encoding: 'utf8' }).trim().split('\n'),
  )
  const problems = []
  if (!pkg.bin?.['heard-hermes']) problems.push('missing heard-hermes executable declaration')
  for (const [name, path] of Object.entries(pkg.bin ?? {})) {
    if (!files.has(`package/${path.replace(/^\.\//, '')}`))
      problems.push(`missing packed executable: ${name}`)
  }
  return problems
}

export function check() {
  const latest = JSON.parse(readFileSync(latestPath, 'utf8'))
  const problems = []
  const file = versioned(latest.version)
  if (!existsSync(file)) problems.push(`missing ${file}`)
  else {
    if (sha256(file) !== latest.sha256) problems.push('latest.json sha256 does not match')
    if (sha256(alias) !== latest.sha256) problems.push('alias does not match the latest version')
    if (packedVersion(file) !== latest.version) problems.push('packed version mismatch')
    problems.push(...checkBinaries(file))
  }
  if (latest.url !== `https://heardme.app/downloads/heard-agent-sdk-${latest.version}.tgz`)
    problems.push('latest.json url is not the versioned file')
  for (const version of latest.versions)
    if (!existsSync(versioned(version))) problems.push(`listed version ${version} is missing`)
  return problems
}

function release(version) {
  const pkg = JSON.parse(readFileSync(join(sdk, 'package.json'), 'utf8'))
  if (pkg.version !== version) throw new Error(`package.json is ${pkg.version}, not ${version}`)
  if (existsSync(versioned(version))) throw new Error(`${version} already released; bump instead`)
  const out = mkdtempSync(join(tmpdir(), 'heard-sdk-'))
  execFileSync('pnpm', ['pack', '--pack-destination', out], { cwd: sdk, stdio: 'inherit' })
  const packed = join(
    out,
    readdirSync(out).find((name) => name.endsWith('.tgz')),
  )
  if (packedVersion(packed) !== version) throw new Error('packed tarball has the wrong version')
  const problems = checkBinaries(packed)
  if (problems.length) throw new Error(problems.join('\n'))
  copyFileSync(packed, versioned(version))
  copyFileSync(packed, alias)
  const latest = JSON.parse(readFileSync(latestPath, 'utf8'))
  const next = {
    ...latest,
    version,
    url: `https://heardme.app/downloads/heard-agent-sdk-${version}.tgz`,
    sha256: sha256(packed),
    minNode: pkg.engines?.node?.replace(/^>=\s*/, '') ?? latest.minNode,
    versions: [...new Set([...latest.versions, version])],
  }
  writeFileSync(latestPath, `${JSON.stringify(next, null, 2)}\n`)
  execFileSync('pnpm', ['exec', 'prettier', '--write', latestPath], { cwd: root })
  console.log(`Released ${version} (${next.sha256}). Update the setup text, commit and deploy.`)
}

if (process.argv[1] === import.meta.filename) {
  const arg = process.argv[2]
  if (arg === '--check') {
    const problems = check()
    for (const problem of problems) console.error(problem)
    process.exit(problems.length ? 1 : 0)
  } else if (/^\d+\.\d+\.\d+$/.test(arg ?? '')) release(arg)
  else {
    console.error('usage: release-agent-sdk.mjs --check | <version>')
    process.exit(2)
  }
}
