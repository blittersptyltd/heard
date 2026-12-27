import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as tls from 'node:tls'
import { SMTPServer } from 'smtp-server'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { deliver, providerCredentials } from './delivery'
import { operatorAction, type OperatorDeps } from './operator'
import { smtpSettings } from './smtp'

const config = {
  host: 'mail.example.org',
  port: 587,
  security: 'starttls',
  auth: { user: 'mailer', pass: 'fixture password ' },
}
const sender = 'team@example.org'
const message = {
  to: 'owner@example.org',
  subject: 'Sample',
  text: 'Plain message',
  html: '<b>HTML message</b>',
  replyTo: 'hello@example.org',
  fromName: 'Heard',
}
afterEach(() => vi.unstubAllEnvs())

it('encrypts the complete connection and keeps an unchanged login when editing a sender', async () => {
  const mutate = vi.fn(),
    encrypt = vi.fn<(value: string) => string>(() => 'encrypted')
  const deps = {
    mutate,
    encrypt,
    provider: vi.fn().mockResolvedValue({ provider: 'smtp' }),
  } as unknown as OperatorDeps
  const action = { action: 'provider.save', provider: 'smtp', enabled: true, sender }
  await operatorAction(deps, 'owner', { ...action, smtp: config })
  expect(JSON.parse(encrypt.mock.calls[0]![0])).toEqual(config)
  expect(mutate).toHaveBeenCalledWith('owner', 'provider.save', {
    provider: 'smtp',
    sender,
    enabled: true,
    encrypted_key: 'encrypted',
  })
  await operatorAction(deps, 'owner', { ...action, enabled: false })
  expect(mutate).toHaveBeenLastCalledWith(
    'owner',
    'provider.save',
    expect.objectContaining({ encrypted_key: null }),
  )
  expect(encrypt).toHaveBeenCalledTimes(1)
  expect(() => providerCredentials({ provider: 'sendgrid', smtp: config })).toThrow()
})
it.each([
  { port: 0 },
  { port: 465 },
  { security: 'plain' },
  { host: 'https://example.org' },
  { host: '127.0.0.1' },
  { port: 12345 },
  { auth: { user: 'only' } },
  { auth: { user: 'sample', pass: 'a\nb' } },
])('rejects invalid SMTP settings %#', (change) => {
  expect(() => smtpSettings({ ...config, ...change })).toThrow()
})
it('permits an exact operator-defined private endpoint only', () => {
  vi.stubEnv('HEARD_SMTP_ENDPOINT', 'mail:1025')
  expect(smtpSettings({ ...config, host: 'mail', port: 1025 }).host).toBe('mail')
  expect(() => smtpSettings({ ...config, host: 'mail', port: 1026 })).toThrow()
})

describe('local mail submission', () => {
  let key: Buffer, cert: Buffer
  beforeAll(() => {
    const dir = mkdtempSync(join(tmpdir(), 'heard-mail-'))
    try {
      execFileSync(
        'openssl',
        [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-nodes',
          '-days',
          '1',
          '-subj',
          '/CN=localhost',
          '-addext',
          'subjectAltName=DNS:localhost',
          '-keyout',
          join(dir, 'key'),
          '-out',
          join(dir, 'cert'),
        ],
        { stdio: 'ignore' },
      )
      key = readFileSync(join(dir, 'key'))
      cert = readFileSync(join(dir, 'cert'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  async function submit(
    security: string,
    { login = true, badPassword = false, noUpgrade = false, trust = true } = {},
  ) {
    const messages: string[] = []
    let authenticated = false
    const server = new SMTPServer({
      secure: security === 'tls',
      key,
      cert,
      disabledCommands: noUpgrade ? ['STARTTLS'] : [],
      authOptional: !login,
      disableReverseLookup: true,
      onAuth(auth, session, done) {
        authenticated =
          session.secure && auth.username === config.auth.user && auth.password === config.auth.pass
        if (authenticated) done(null, { user: auth.username })
        else done(Error('private test response'))
      },
      onData(stream, session, done) {
        let data = ''
        stream.on('data', (part) => {
          data += part.toString()
        })
        stream.on('end', () => {
          if (session.secure) messages.push(data)
          done()
        })
      },
    })
    server.on('error', () => {})
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.server.address()
    const roots = tls.getCACertificates()
    try {
      if (!address || typeof address === 'string') throw Error('Missing local SMTP address')
      if (trust) tls.setDefaultCACertificates([...roots, cert.toString()])
      vi.stubEnv('HEARD_SMTP_ENDPOINT', 'localhost:' + address.port)
      const smtp = {
        host: 'localhost',
        port: address.port,
        security,
        auth: login ? { ...config.auth, ...(badPassword ? { pass: 'wrong' } : {}) } : undefined,
      }
      const secret = providerCredentials({ provider: 'smtp', smtp })!
      const result = await deliver('smtp', sender, secret, message)
      return { messages, result, authenticated }
    } finally {
      tls.setDefaultCACertificates(roots)
      await new Promise<void>((resolve) => server.close(resolve))
    }
  }
  it.each(['tls', 'starttls'])('delivers multipart mail using %s', async (security) => {
    const { result, messages, authenticated } = await submit(security)
    expect(result.status, result.result).toBe('accepted')
    expect(authenticated).toBe(true)
    expect(messages).toHaveLength(1)
    for (const value of [
      message.text,
      message.html,
      message.to,
      message.replyTo,
      sender,
      'multipart/alternative',
    ])
      expect(messages[0]).toContain(value)
  })
  it('supports submission without login', async () => {
    const { result, messages, authenticated } = await submit('starttls', { login: false })
    expect(result.status).toBe('accepted')
    expect(authenticated).toBe(false)
    expect(messages).toHaveLength(1)
  })
  it.each([{ badPassword: true }, { noUpgrade: true }, { trust: false }])(
    'does not send when TLS or authentication fails %#',
    async (opts) => {
      const { result, messages, authenticated } = await submit('starttls', opts)
      expect(result.status).not.toBe('accepted')
      expect(result.result).not.toContain('private test response')
      expect(messages).toHaveLength(0)
      expect(authenticated).toBe(false)
    },
  )
})
