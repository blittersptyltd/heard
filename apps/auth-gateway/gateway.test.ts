import { test } from 'node:test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import {
  isOpenIdBrowserRoute,
  matrixLogin,
  routeRequest,
  trustedHeader,
  agentWriteKind,
  publicationMetadata,
  AgentWriteLimiter,
} from './gateway.ts'
test('meters outer writes while leaving sync, encryption keys, typing and standard receipts available', () => {
  assert.equal(
    agentWriteKind('/_matrix/client/v3/rooms/%21abc%3Alocal/send/m.room.encrypted/task', 'PUT'),
    'event',
  )
  assert.equal(agentWriteKind('/_matrix/media/v3/upload?filename=test', 'POST'), 'upload')
  for (const path of [
    '/_matrix/client/v3/sync',
    '/_matrix/client/v3/keys/upload',
    '/_matrix/client/v3/rooms/abc/typing/me',
    '/_matrix/client/v3/rooms/abc/receipt/m.read/event',
  ])
    assert.equal(agentWriteKind(path, 'POST'), undefined)
  let now = 1000
  const limiter = new AgentWriteLimiter(() => now)
  for (let i = 0; i < 120; i++) assert.equal(limiter.consume('@ai.kirra:local'), true)
  assert.equal(limiter.consume('@ai.kirra:local'), false)
  assert.equal(limiter.consume('@ai.tilly:local'), true)
  assert.equal(limiter.bytes('@ai.kirra:local', 512 * 1024 * 1024), true)
  assert.equal(limiter.bytes('@ai.kirra:local', 1), false)
  now += 86_400_001
  assert.equal(limiter.consume('@ai.kirra:local'), true)
  assert.equal(limiter.bytes('@ai.kirra:local', 1), true)
})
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
  let upstreamPath = ''
  const upstream = createServer((req, res) => {
    upstreamCalls++
    upstreamPath = req.url ?? ''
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
    FEDERATION_WORKER_KEY: 'private'.repeat(6),
    PORT: 8008,
  })
  gateway.listen(0, '127.0.0.1')
  await once(gateway, 'listening')
  try {
    const base = address(gateway)
    for (const headers of [{}, { 'x-heard-gateway-key': 'wrong' }] as HeadersInit[]) {
      const denied = await fetch(base + '/_heard/federation/check', {
        method: 'POST',
        headers,
        body: '{}',
      })
      assert.equal(denied.status, 403)
    }
    assert.equal(upstreamCalls, 0)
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
    const rulePath =
      '/_matrix/client/v3/pushrules/global/override/' +
      encodeURIComponent(
        'au.heard.push.v1.comment.' +
          encodeURIComponent('!room:heardme.app') +
          '.' +
          encodeURIComponent('$event'),
      )
    const rule = await fetch(base + rulePath, { method: 'PUT', body: '{}' })
    assert.equal(rule.status, 200)
    assert.equal(upstreamPath, rulePath)
    assert.equal(upstreamCalls, 3)
  } finally {
    gateway.closeAllConnections()
    gateway.close()
    auth.closeAllConnections()
    auth.close()
    upstream.closeAllConnections()
    upstream.close()
  }
})

test('HTTP gateway applies one agent-account limit across tokens and keeps sync available', async () => {
  const { createServer } = await import('node:http')
  const { createGatewayServer } = await import('./server.ts')
  let writes = 0
  let identities = 0
  const upstream = createServer(async (req, res) => {
    if (req.url === '/api/automation') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true }))
      return
    }
    if (req.url?.endsWith('/whoami')) {
      identities++
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ user_id: '@ai.kirra:local' }))
      return
    }
    for await (const _chunk of req) void _chunk
    if (req.method === 'PUT') writes++
    res
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ event_id: '$sent' }))
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const gateway = createGatewayServer({
    MATRIX_UPSTREAM: `http://127.0.0.1:${(upstream.address() as { port: number }).port}`,
    HEARD_AUTH_URL: `http://127.0.0.1:${(upstream.address() as { port: number }).port}/api/auth`,
    AUTH_GATEWAY_KEY: 'test-only-key'.repeat(4),
    PORT: 8008,
  })
  gateway.listen(0, '127.0.0.1')
  await once(gateway, 'listening')
  try {
    const base = `http://127.0.0.1:${(gateway.address() as { port: number }).port}`
    for (let i = 0; i < 121; i++) {
      const response = await fetch(
        `${base}/_matrix/client/v3/rooms/room/send/m.room.encrypted/${i}`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer fixture-token-${i % 2}` },
          body: '{}',
        },
      )
      assert.equal(response.status, i < 120 ? 200 : 429)
      await response.text()
    }
    assert.equal(writes, 120)
    assert.equal(identities, 2)
    const sync = await fetch(`${base}/_matrix/client/v3/sync`)
    assert.equal(sync.status, 200)
    await sync.text()
  } finally {
    gateway.closeAllConnections()
    gateway.close()
    upstream.closeAllConnections()
    upstream.close()
  }
})

test('contact names pass with safe keys while double encoding remains blocked', () => {
  const user = '@braddown:heardme.app'
  const contact = '@ai.elon_management:heardme.app'
  const path = (key: string) =>
    `/_matrix/client/v3/user/${encodeURIComponent(user)}/account_data/${encodeURIComponent(key)}`
  assert.equal(
    routeRequest(path(`au.heard.contact_name.${encodeURIComponent(contact)}`), 'PUT', false),
    'deny',
  )
  const safeKey = `au.heard.contact_name.v2.${Buffer.from(contact).toString('hex')}`
  assert.equal(routeRequest(path(safeKey), 'PUT', false), 'proxy')
})

test('allows opaque encoded push rule IDs without weakening route guards', () => {
  const id =
    'au.heard.push.v1.comment.' +
    encodeURIComponent('!room:heardme.app') +
    '.' +
    encodeURIComponent('$event_id')
  for (const suffix of ['', '/actions', '/enabled'])
    assert.equal(
      routeRequest(
        '/_matrix/client/v3/pushrules/global/override/' + encodeURIComponent(id) + suffix,
        'PUT',
        false,
      ),
      'proxy',
    )
  for (const path of [
    '/_matrix/client/v3/pushrules/global/override/%252e%252e/%252e%252e/account/password',
    '/_matrix/client/v3/pushrules/global/override/%252faccount%252fpassword',
    '/_matrix/client/v3/pushrules/global/override/%255c..',
    '/_matrix/client/v3/account/%2570assword',
  ])
    assert.equal(routeRequest(path, 'PUT', false), 'deny')
})

test('limits provider redirects to the configured Heard callback and leaves token exchange private', () => {
  const provider = 'heard-web',
    app = 'https://heard.example'
  const state = 'A'.repeat(43)
  const callback = app + '/api/auth/openid/callback?state=' + state
  const start = '/_matrix/client/v3/login/sso/redirect/' + provider
  const target = (url: string) => start + '?' + new URLSearchParams({ redirectUrl: url })
  assert.equal(isOpenIdBrowserRoute(target(callback), 'GET', provider, app), true)
  assert.equal(isOpenIdBrowserRoute(target(callback), 'GET'), false)
  for (const url of [
    'https://other.example/callback',
    callback + '&next=elsewhere',
    app + '/other',
  ]) {
    assert.equal(isOpenIdBrowserRoute(target(url), 'GET', provider, app), false)
  }
  const brokerCallback = '/_tuwunel/sso/callback/heard-web'
  assert.equal(isOpenIdBrowserRoute(brokerCallback, 'GET', provider, app), true)
  assert.equal(isOpenIdBrowserRoute(brokerCallback, 'POST', provider, app), false)
  assert.equal(isOpenIdBrowserRoute(brokerCallback + '/extra', 'GET', provider, app), false)
  assert.equal(routeRequest('/_matrix/client/v3/login', 'POST', false), 'login')
  assert.equal(matrixLogin.safeParse({ type: 'm.login.token', token: 'test-only' }).success, false)
})
test('isolates the signed pilot inbox and strips client secrets', async (t) => {
  const { createGatewayServer } = await import('./server.ts')
  const gateway = createGatewayServer({
    MATRIX_UPSTREAM: 'http://localhost',
    HEARD_AUTH_URL: 'http://localhost',
    AUTH_GATEWAY_KEY: 'g'.repeat(32),
    FEDERATION_WORKER_KEY: 'w'.repeat(32),
    PORT: 0,
  })
  gateway.listen(0, '127.0.0.1')
  await once(gateway, 'listening')
  t.after(() => gateway.close())
  const address = gateway.address()
  if (!address || typeof address === 'string') throw Error()
  const base = 'http://127.0.0.1:' + address.port
  const send = fetch
  const relay = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://heard-federation-pilot.railway.internal:8080/delivery')
    const message = JSON.parse(String(init.body))
    assert.deepEqual(message.headers, {
      host: 'heardme.app',
      signature: 'sig',
      date: 'date',
      digest: 'digest',
      'content-type': 'application/json',
      accept: '*/*',
      'user-agent': 'tester',
    })
    assert.equal(Buffer.from(message.body, 'base64').toString(), '{"raw": true}')
    assert.equal(new Headers(init.headers).get('x-worker-key'), 'w'.repeat(32))
    return new Response(null, { status: 202 })
  })
  const inbox = base + '/ap/braddown/inbox'
  const init = {
    method: 'POST',
    headers: {
      signature: 'sig',
      digest: 'digest',
      date: 'date',
      'content-type': 'application/json',
      'user-agent': 'tester',
      authorization: 'bad',
      cookie: 'bad',
      'x-worker-key': 'bad',
    },
    body: '{"raw": true}',
  }
  assert.equal((await send(inbox, init)).status, 202)
  assert.equal((await send(inbox + '?foo', init)).status, 403)
  assert.equal((await send(inbox.replace('braddown', 'other'), init)).status, 403)
  assert.equal((await send(inbox, { method: 'POST' })).status, 400)
  assert.equal((await send(inbox, { ...init, body: 'a'.repeat(65537) })).status, 413)
  assert.equal(relay.mock.callCount(), 1)
})

test('routes only public profile Note reads without forwarding viewer credentials', async (t) => {
  const { createGatewayServer } = await import('./server.ts')
  const gateway = createGatewayServer({
    MATRIX_UPSTREAM: 'http://localhost',
    HEARD_AUTH_URL: 'http://localhost',
    AUTH_GATEWAY_KEY: 'g'.repeat(32),
    FEDERATION_WORKER_KEY: 'w'.repeat(32),
    PORT: 0,
  })
  gateway.listen(0, '127.0.0.1')
  await once(gateway, 'listening')
  t.after(() => gateway.close())
  const address = gateway.address()
  if (!address || typeof address === 'string') throw Error()
  const base = 'http://127.0.0.1:' + address.port + '/_heard/public-post/'
  const send = fetch
  const actor = 'https://heardme.app/ap/demo'
  let status = 200
  let mismatch = false
  const relay = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://heard-federation-pilot.railway.internal:8080/post')
    assert.deepEqual(init.headers, {
      'content-type': 'application/json',
      'x-worker-key': 'w'.repeat(32),
    })
    const message = JSON.parse(String(init.body))
    assert.deepEqual(message, { username: 'demo', eventId: '$abc', literal: message.literal })
    return Response.json(
      {
        id: actor + '/posts/' + (message.literal ? '$' : '%24') + 'abc',
        type: 'Note',
        attributedTo: mismatch ? 'other' : actor,
        to: ['https://www.w3.org/ns/activitystreams#Public'],
      },
      { status },
    )
  })
  const url = base + 'demo/literal/abc'
  assert.equal((await send(url, { method: 'POST' })).status, 405)
  assert.equal((await send(base + 'herd.' + 'a'.repeat(32) + '/literal/abc')).status, 404)
  assert.equal((await send(url + '/more')).status, 404)
  assert.equal(relay.mock.callCount(), 0)
  for (const form of ['literal', 'encoded']) {
    const result = await send(base + 'demo/' + form + '/abc?query=ignored', {
      headers: { authorization: 'Bearer fake', cookie: 'test=1' },
    })
    assert.equal(result.status, 200)
    assert.equal(result.headers.get('content-type'), 'application/activity+json')
    assert.equal(result.headers.get('cache-control'), 'no-store')
    assert.equal(
      (await result.json()).id,
      actor + '/posts/' + (form === 'literal' ? '$' : '%24') + 'abc',
    )
  }
  assert.equal(await (await send(url, { method: 'HEAD' })).text(), '')
  mismatch = true
  assert.equal((await send(url)).status, 503)
  status = 404
  assert.equal((await send(url)).status, 404)
  status = 503
  assert.equal((await send(url)).headers.get('retry-after'), '1')
})

test('sends metadata only and leaves hand-written messages alone', () => {
  const person = '@alex:local',
    agent = '@agent.weather:local'
  const raw = {
    body: 'private',
    images: [{ url: 'private' }],
    disclosure: { aiMedia: [0], declared: true },
  }
  assert.deepEqual(publicationMetadata(person, 'au.heard.post', raw), {
    actor: person,
    post: true,
    builtIn: false,
    service: false,
    scheduled: false,
    origin: raw.disclosure,
  })
  assert.equal(publicationMetadata(person, 'm.room.message', { body: 'hi' }), undefined)
  assert.equal(
    publicationMetadata(person, 'm.room.encrypted', { ciphertext: 'private' }),
    undefined,
  )
  assert.equal(
    publicationMetadata(agent, 'm.room.encrypted', { ciphertext: 'private' })?.service,
    true,
  )
  assert.equal(publicationMetadata(person, 'm.room.message', { scheduled: true })?.scheduled, true)
})
