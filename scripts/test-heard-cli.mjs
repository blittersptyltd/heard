// Run in a universal release directory. No real provider credentials, DNS or public listeners.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { randomUUID } from 'node:crypto'

const tmp = mkdtempSync(join(tmpdir(), 'heard-wizard-'))
const cli = resolve('heard')
const env = { PATH: process.env.PATH, HOME: tmp }
const key = randomUUID(),
  publish = randomUUID()
function call(args, input = '', status = 0) {
  const result = spawnSync(cli, args, { env, cwd: tmp, input, encoding: 'utf8', timeout: 15000 })
  if (result.error) throw result.error
  const text = result.stdout + result.stderr
  assert(!text.includes(key) && !text.includes(publish))
  assert.equal(result.status, status, 'Unexpected exit for ' + args.join(' '))
  if (args.includes('--json')) {
    const output = JSON.parse(result.stdout)
    assert.equal(output.ok, status === 0)
    return output
  }
  return text
}
const json = (args, status) => call([...args, '--json'], '', status)
const domain = ['--domain', 'social.example.org']
const dry = ['install', '--dry-run']
const read = (state, file) => parseEnv(readFileSync(join(state, file), 'utf8'))
try {
  assert.equal(json(['plan']).plans.length, 3)
  for (const flag of ['--vps', '--cloud', '--local']) {
    const plan = json([...dry, flag, ...(flag === '--local' ? [] : domain)])
    assert.equal(plan.stage, 'preview')
    assert(!existsSync(plan.state))
  }
  json(['install', '--yes'], 1)
  json(['install', '--local'], 1)
  json([...dry, '--local', '--vps'], 1)
  json([...dry, '--local', ...domain], 1)
  json([...dry, '--vps', '--domain', 'https://example.org/'], 1)
  json([...dry, '--cloud'], 1)
  json([...dry, '--local', '--state', 'relative'], 1)
  json([...dry, '--local', '--state', join(resolve('.'), 'inside')], 1)
  assert.match(call(['install'], 'q\n'), /Cancelled/)
  assert.match(call(['install'], '2\nexample.org\n\nn\n'), /Cancelled/)
  assert(!existsSync(join(tmp, '.heard-vps')))
  assert.match(call(['install'], '1\nbad\nExample.org\n\n\ny\n'), /needs-settings/)
  const hosted = join(tmp, '.heard-hosted')
  assert.equal(read(hosted, 'instance.env').DOMAIN, 'example.org')
  assert.equal(read(hosted, 'vercel.env').OPERATOR_ACCESS_MODE, 'local-owner')
  assert.match(json(['setup-link', '--cloud'], 1).error, /private terminal/)
  assert.match(call(['setup-link', '--cloud'], '', 1), /interactive terminal/)
  assert.equal(json(['doctor'], 1).missing.length, 4)
  const source = join(tmp, 'db.env')
  const state = join(tmp, 'configured')
  const args = [
    'install',
    '--cloud',
    ...domain,
    '--supabase-env',
    source,
    '--state',
    state,
    '--yes',
  ]
  const data =
    'SUPABASE_URL=https://db.example.org\nSUPABASE_SERVICE_ROLE_KEY=' +
    key +
    '\nNEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=' +
    publish +
    '\nIGNORED=1\n'
  writeFileSync(source, data)
  chmodSync(source, 0o644)
  json(args, 1)
  chmodSync(source, 0o600)
  writeFileSync(source, data.replace(publish, key))
  json(args, 1)
  assert(!existsSync(state))
  writeFileSync(source, data)
  assert.equal(json(args).stage, 'provider-setup')
  const web = read(state, 'vercel.env')
  assert(
    web.SUPABASE_SERVICE_ROLE_KEY === key && web.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY === publish,
  )
  assert(!web.IGNORED)
  assert.equal(web.NEXT_PUBLIC_SUPABASE_URL, web.SUPABASE_URL)
  assert(json(['doctor', '--state', state]).configured)
  json(args, 1)
  json(['status', '--vps', '--state', state], 1)
  json(['start', '--state', state, '--yes'], 1)
  assert.match(call(['install', '--prepare-only'], '2\nexample.org\n\ny\n'), /prepared/)
  assert.match(call(['install', '--prepare-only'], 'invalid\n3\n\ny\n'), /prepared/)
  assert.equal(read(join(tmp, '.heard-local'), 'compose.env').HEARD_WEB_BIND, '127.0.0.1:3000:3000')
  assert.equal(read(join(tmp, '.heard-vps'), 'compose.env').HEARD_WEB_BIND, '80:80')
  json(['status'], 1)
  const first = read(join(tmp, '.heard-local'), 'first-run.env')
  json(['install', '--local', '--yes'], 1)
  const output = call(['install', '--local', '--prepare-only', '--yes'], '', 1)
  assert(!output.includes(first.INVITE) && !output.includes(first.ADMIN_PASSWORD))
  assert(read(join(tmp, '.heard-local'), 'first-run.env').INVITE === first.INVITE)
  console.log('All three guided and JSON setup flows passed')
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
