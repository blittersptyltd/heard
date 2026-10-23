import { test } from 'node:test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { routeRequest, trustedHeader } from './gateway.ts'
test('allows unversioned Matrix discovery without opening unversioned credential routes', () => {
  for (const method of ['GET', 'HEAD'])
    assert.equal(routeRequest('/_matrix/client/versions', method, false), 'proxy')
  assert.equal(routeRequest('/_matrix/client/versions', 'POST', false), 'deny')
  assert.equal(routeRequest('/_matrix/client/login', 'POST', false), 'deny')
  assert.equal(routeRequest('/_matrix/client/account/password', 'POST', false), 'deny')
})
test('intercepts password login across Matrix API versions', () => {
  for (const version of ['v3', 'r0', 'v1', 'unstable']) {
    assert.equal(routeRequest(`/_matrix/client/${version}/login`, 'POST', false), 'login')
    assert.equal(routeRequest(`/_matrix/client/${version}/login`, 'GET', false), 'proxy')
  }
})
test('blocks every public credential reset, issuance and privileged route', () => {
  for (const path of [
    '/_matrix/client/v3/account/password',
    '/_matrix/client/r0/account/password/email/requestToken',
    '/_matrix/client/v3/account/3pid/add',
    '/_matrix/client/v3/register',
    '/_matrix/client/v1/login/get_token',
    '/_matrix/client/unstable/org.matrix.msc3882/login/token',
    '/_synapse/admin/v2/users/@brad:heardme.app',
    '/_tuwunel/oidc/token',
  ]) {
    for (const method of ['GET', 'POST', 'PUT', 'DELETE'])
      assert.equal(routeRequest(path, method, false), 'deny', `${method} ${path}`)
  }
})
test('rejects encoded route bypasses but preserves ordinary encoded room IDs', () => {
  for (const path of [
    '/_matrix/client/v3/account/%70assword',
    '/_matrix/client/v3/%2e%2e/login',
    '/_matrix/client/v3/account/%2570assword',
    '/_matrix/client/v3/account//password',
    '/_matrix/client/v3/account%2fpassword',
  ])
    assert.equal(routeRequest(path, 'POST', false), 'deny', path)
  assert.equal(
    routeRequest('/_matrix/client/v3/rooms/%21abc%3Aheardme.app/state', 'GET', false),
    'proxy',
  )
})
test('privileged bypass requires the exact secret and keeps the normal Matrix data path', () => {
  assert.equal(trustedHeader('wrong', 'x'.repeat(32)), false)
  assert.equal(trustedHeader('x'.repeat(32), 'x'.repeat(32)), true)
  assert.equal(routeRequest('/_matrix/client/v3/account/password', 'POST', true), 'proxy')
  assert.equal(routeRequest('/_matrix/client/v3/sync?since=abc', 'GET', false), 'proxy')
})

test('HTTP gateway isolates credentials while streaming ordinary Matrix requests', async () => {
  const { createServer } = await import('node:http')
  const { createGatewayServer } = await import('./server.ts')
  const key = 'test-only-secret'.repeat(3)
  let upstreamCalls = 0
  const upstream = createServer((req, res) => {
    upstreamCalls++
    assert.equal(req.headers['x-heard-gateway-key'], undefined)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ upstream: true }))
  })
  const auth = createServer(async (req, res) => {
    assert.equal(req.headers['x-heard-gateway-key'], key)
    let raw = ''
    for await (const chunk of req) raw += chunk.toString()
    const body = JSON.parse(raw)
    res.writeHead(401, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ methods: ['totp'], error: 'Second factor required' }))
    assert.equal(body.action, 'login')
  })
  upstream.listen(0, '127.0.0.1')
  auth.listen(0, '127.0.0.1')
  await Promise.all([once(upstream, 'listening'), once(auth, 'listening')])
  const address = (server: ReturnType<typeof createServer>) =>
    `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const gateway = createGatewayServer({
    MATRIX_UPSTREAM: address(upstream),
    HEARD_AUTH_URL: address(auth),
    AUTH_GATEWAY_KEY: key,
    PORT: 8008,
  })
  gateway.listen(0, '127.0.0.1')
  await once(gateway, 'listening')
  try {
    const base = address(gateway)
    const sync = await fetch(`${base}/_matrix/client/v3/sync`)
    assert.deepEqual(await sync.json(), { upstream: true })
    const login = await fetch(`${base}/_matrix/client/v3/login`, {
      method: 'POST',
      body: JSON.stringify({ type: 'm.login.password', user: 'alice', password: 'password' }),
    })
    assert.equal(login.status, 401)
    assert.equal((await login.json()).errcode, 'M_UNAUTHORIZED')
    const reset = await fetch(`${base}/_matrix/client/v3/account/password`, { method: 'POST' })
    assert.equal(reset.status, 403)
    assert.equal(upstreamCalls, 1)
    const trusted = await fetch(`${base}/_matrix/client/v3/login`, {
      method: 'POST',
      headers: { 'x-heard-gateway-key': key },
      body: '{}',
    })
    assert.equal(trusted.status, 200)
    assert.equal(upstreamCalls, 2)
  } finally {
    gateway.closeAllConnections()
    gateway.close()
    auth.closeAllConnections()
    auth.close()
    upstream.closeAllConnections()
    upstream.close()
  }
})
