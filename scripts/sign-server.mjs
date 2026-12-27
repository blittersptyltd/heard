// Usage: node scripts/sign-server.mjs DIR BASE_REF CHANNEL SUMMARY. Never put keys in the checkout.
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { sign } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { sha, validate } from '../deploy/updates/feed.mjs'
const [dir, ref, channel, summary] = process.argv.slice(2)
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const version = (ref) =>
  git('show', ref + ':apps/web/src/lib/server-version.ts').match(/serverVersion = '([\d.]+)'/)[1]
assert(!git('status', '--porcelain'), 'Clean release checkout required')
const revision = git('rev-parse', 'HEAD'),
  base = git('rev-parse', ref + '^{commit}')
git('merge-base', '--is-ancestor', base, revision)
assert(
  git('diff', '--name-only', base, revision)
    .split('\n')
    .every((p) => p.startsWith('apps/web/src/') || p.startsWith('docs/')),
  'Only web-source releases are supported',
)
const file = join(dir, 'heard-server-universal-' + revision.slice(0, 12) + '.tar.gz')
const built = JSON.parse(execFileSync('tar', ['-xOf', file, 'heard-server/release.json']))
assert(built.revision === revision && built.profile === null)
const bytes = Buffer.from(
  JSON.stringify(
    {
      format: 1,
      version: version('HEAD'),
      from: version(base),
      revision,
      base,
      scope: 'web',
      channel,
      summary,
      digest: sha(readFileSync(file)),
      expires: new Date(Date.now() + 90 * 86400000).toISOString(),
    },
    null,
    2,
  ) + '\n',
)
const signature = sign(null, bytes, readFileSync(process.env.HEARD_SIGNING_KEY))
validate(bytes, signature, channel, version('HEAD'))
writeFileSync(join(dir, 'manifest.json'), bytes, { flag: 'wx' })
writeFileSync(join(dir, 'manifest.sig'), signature, { flag: 'wx' })
