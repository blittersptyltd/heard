// Anonymous deployment smoke test. Pass a local public Person, Service or Group handle.
import assert from 'node:assert/strict'

const match = /^@?([a-z0-9_.-]+)@([a-z0-9.-]+)$/i.exec(process.argv[2] ?? '')
if (!match) throw Error('Usage: node scripts/check-federation.mjs user@your.server')
const [, user, host] = match
const origin = 'https://' + host
async function read(url, accept) {
  const response = await fetch(url, {
    headers: { Accept: accept },
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  assert.equal(response.status, 200, url + ' returned ' + response.status)
  return response.json()
}
const handle = 'acct:' + user + '@' + host
const finger = await read(
  origin + '/.well-known/webfinger?' + new URLSearchParams({ resource: handle }),
  'application/jrd+json',
)
assert.equal(finger.subject, handle)
const actorId = finger.links.find(
  (link) => link.rel === 'self' && link.type === 'application/activity+json',
)?.href
assert.equal(new URL(actorId).origin, origin)
const actor = await read(actorId, 'application/activity+json')
assert.equal(actor.id, actorId)
assert.equal(actor.preferredUsername, user)
assert.ok(['Person', 'Group', 'Service'].includes(actor.type))
assert.equal(actor.publicKey.owner, actorId)
assert.match(actor.publicKey.publicKeyPem, /BEGIN PUBLIC KEY/)
for (const url of [actor.inbox, actor.outbox, actor.url]) assert.equal(new URL(url).origin, origin)
const outbox = await read(actor.outbox, 'application/activity+json')
assert.equal(outbox.type, 'OrderedCollection')
if (outbox.first) {
  assert.equal(new URL(outbox.first).origin, origin)
  const page = await read(outbox.first, 'application/activity+json')
  assert.equal(page.partOf, actor.outbox)
  assert.ok(Array.isArray(page.orderedItems))
}
console.log(user + '@' + host + ' verified: ' + actor.type + ', signing key, inbox and outbox.')
