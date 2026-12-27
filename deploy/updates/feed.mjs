import { createHash, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const repo = 'blittersptyltd/heard'
const publisher = readFileSync(new URL('publisher.pub', import.meta.url))
const version = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/
const rank = (v) => v.split('.').reduce((n, i) => n * 100000 + Number(i), 0)
export const assets = (v) => 'https://github.com/' + repo + '/releases/download/server-v' + v + '/'
export function validate(bytes, signature, channel, versionTag, key = publisher) {
  assert(verify(null, bytes, key, signature), 'Invalid release signature')
  const m = JSON.parse(bytes)
  assert(
    m.format === 1 &&
      m.channel === channel &&
      ['preview', 'stable'].includes(channel) &&
      m.scope === 'web',
    'Unsupported update',
  )
  assert(
    version.test(m.version) &&
      version.test(m.from) &&
      rank(m.version) > rank(m.from) &&
      m.version === versionTag,
    'Invalid version',
  )
  assert(
    /^[a-f0-9]{40}$/.test(m.revision) &&
      /^[a-f0-9]{40}$/.test(m.base) &&
      /^[a-f0-9]{64}$/.test(m.digest),
    'Invalid digest',
  )
  assert(typeof m.summary === 'string' && m.summary.length <= 300 && m.summary.length > 0)
  assert(
    new Date(m.expires).toISOString() === m.expires && Date.parse(m.expires) > Date.now(),
    'Expired release',
  )
  return m
}

export async function download(url, limit) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(limit > 1e6 ? 120000 : 15000),
    headers: { 'User-Agent': 'Heard-server-updater' },
  })
  if (!r.ok || !r.url.startsWith('https://')) throw Error('Release download failed ' + r.status)
  const chunks = []
  for await (const block of r.body) {
    limit -= block.length
    if (limit < 0) throw Error('Oversized release')
    chunks.push(block)
  }
  return Buffer.concat(chunks)
}
export async function check(config, current) {
  const list = JSON.parse(
    await download('https://api.github.com/repos/' + repo + '/releases?per_page=100', 1000000),
  )
  const eligible = list
    .filter(
      (r) =>
        !r.draft &&
        r.tag_name.startsWith('server-v') &&
        version.test(r.tag_name.slice(8)) &&
        r.prerelease === (config.channel === 'preview'),
    )
    .map((r) => r.tag_name.slice(8))
    .sort((a, b) => rank(b) - rank(a))
  // Take the first supported step. Never skip an intermediate upgrade.
  const target = eligible.filter((v) => rank(v) > rank(current.version)).at(-1)
  if (!target) return null
  const url = assets(target)
  const m = validate(
    await download(url + 'manifest.json', 8192),
    await download(url + 'manifest.sig', 128),
    config.channel,
    target,
  )
  assert(
    m.from === current.version && m.base === current.revision,
    'Release requires another baseline',
  )
  return m
}
