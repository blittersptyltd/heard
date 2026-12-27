import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { validate } from '../deploy/updates/feed.mjs'
import { approve, transition } from '../deploy/updates/runner.mjs'
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const candidate = {
  format: 1,
  scope: 'web',
  channel: 'preview',
  from: '0.1.0',
  version: '0.1.1',
  base: 'a'.repeat(40),
  revision: 'b'.repeat(40),
  digest: 'c'.repeat(64),
  summary: 'Test',
  expires: new Date(Date.now() + 100000).toISOString(),
}
function signed(changes = {}, tamper = false) {
  const bytes = Buffer.from(JSON.stringify({ ...candidate, ...changes }))
  return validate(
    bytes,
    sign(null, tamper ? Buffer.from('wrong') : bytes, privateKey),
    'preview',
    '0.1.1',
    publicKey,
  )
}
test('valid web manifest, rejects wrong signature, scope, downgrade, expiration and channel', () => {
  assert.deepEqual(signed(), candidate)
  assert.throws(() => signed({}, true))
  for (const changes of [
    { scope: 'db' },
    { from: '0.1.2' },
    { channel: 'stable' },
    { expires: new Date(0).toISOString() },
  ])
    assert.throws(() => signed(changes))
})
test('approval cannot be reused for another release, digest or after timeout', () => {
  const req = { ...candidate, action: 'update', at: new Date().toISOString() }
  approve(req, candidate)
  for (const changes of [
    { action: 'check' },
    { digest: 'd'.repeat(64) },
    { version: '0.1.2' },
    { at: new Date(0).toISOString() },
  ])
    assert.throws(() => approve({ ...req, ...changes }, candidate))
})
test('failed post-switch health restores and verifies the previous build', async () => {
  const events = []
  const result = await transition(
    { switchTo: () => events.push('switch'), restore: () => events.push('restore') },
    { target: 'new', before: 'old' },
    async (id) => {
      events.push(id)
      if (id === 'new') throw Error()
    },
    (phase) => events.push(phase),
  )
  assert.equal(result, 'recovered')
  assert.deepEqual(events, ['switching', 'switch', 'new', 'recovering', 'restore', 'old'])
})
test('failure to restore cannot be reported as recovered', async () => {
  await assert.rejects(
    transition(
      {
        switchTo() {
          throw Error()
        },
        restore() {
          throw Error('manual recovery')
        },
      },
      {},
      async () => {},
      () => {},
    ),
    /manual recovery/,
  )
})

import { stagedHostname } from '../deploy/updates/adapters.mjs'
test('Vercel CLI plain and structured results bind the staged host', () => {
  const url = 'https://pilot.vercel.app'
  for (const output of [url, JSON.stringify({ status: 'ok', deployment: { url } })])
    assert.equal(stagedHostname(output), 'pilot.vercel.app')
  assert.throws(() => stagedHostname('https://pilot.vercel.app.example.org'))
  assert.throws(() => stagedHostname('{"status":"action_required"}'))
})
