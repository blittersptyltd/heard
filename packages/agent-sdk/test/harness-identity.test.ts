import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { grokIdentity, hermesIdentity } from '../src/harness-identity.js'

it('resolves simultaneous starts and aliases to a single persistent Hermes identity', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'heard-pair-'))
  try {
    const home = join(dir, 'summer'),
      alias = join(dir, 'alias'),
      other = join(dir, 'other')
    await mkdir(home)
    await mkdir(other)
    await symlink(home, alias)
    const ids = await Promise.all([
      hermesIdentity(home),
      hermesIdentity(alias),
      hermesIdentity(home),
    ])
    expect(new Set(ids).size).toBe(1)
    expect(await hermesIdentity(other)).not.toBe(ids[0])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
it('requires the same Grok routine and sender key', () => {
  const config = { webhookUrl: 'https://test.invalid/routine/1', senderKey: 'first' }
  expect(grokIdentity(config)).toMatch(/^[a-f0-9]{64}$/)
  expect(grokIdentity({ ...config, senderKey: 'second' })).not.toBe(grokIdentity(config))
  expect(grokIdentity({ ...config, webhookUrl: 'https://test.invalid/routine/2' })).not.toBe(
    grokIdentity(config),
  )
})
