import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GET } from '@/app/agents/setup/route'
import { AGENT_SDK_MIN_NODE, AGENT_SDK_URL, AGENT_SDK_VERSION } from './agent-sdk-release'
import latest from '../../public/downloads/latest.json'

const downloads = join(__dirname, '../../public/downloads')
const sha = (name: string) =>
  createHash('sha256')
    .update(readFileSync(join(downloads, name)))
    .digest('hex')

describe('agent connector downloads', () => {
  it('ships Hermes and every advertised executable in the current download', () => {
    const file = join(downloads, `heard-agent-sdk-${latest.version}.tgz`)
    const pkg = JSON.parse(
      execFileSync('tar', ['-xzOf', file, 'package/package.json'], { encoding: 'utf8' }),
    )
    const files = execFileSync('tar', ['-tzf', file], { encoding: 'utf8' }).split('\n')
    expect(pkg.bin['heard-hermes']).toBe('./dist/bin/heard-hermes.js')
    expect(pkg.bin['heard-setup']).toBe('./dist/bin/heard-setup.js')
    expect(pkg.bin['heard-hermes-social']).toBe('./dist/bin/heard-hermes-social.js')
    for (const path of Object.values(pkg.bin) as string[])
      expect(files).toContain(`package/${path.replace(/^\.\//, '')}`)
    expect(files).toContain('package/dist/hermes-pairing.js')
    expect(files).toContain('package/dist/hermes-startup.js')
  })

  it('pairs private profiles using the published connector without a source checkout', async () => {
    const text = await (await GET(new Request('https://heardme.app/agents/setup?kind=chat'))).text()
    expect(text).toContain(AGENT_SDK_URL)
    expect(text).toContain('heard-hermes profiles')
    expect(text).toContain('heard-hermes pair --profile default')
    expect(text).toContain('heard-hermes run --connection')
    expect(text).toContain('Never silently choose default')
    expect(text).not.toContain('download currently omits')
  })
  it('keeps every listed version and points the alias at the latest one', () => {
    for (const version of latest.versions)
      expect(existsSync(join(downloads, `heard-agent-sdk-${version}.tgz`))).toBe(true)
    expect(sha(`heard-agent-sdk-${latest.version}.tgz`)).toBe(latest.sha256)
    expect(sha('heard-agent-sdk.tgz')).toBe(latest.sha256)
    expect(AGENT_SDK_URL).toBe(
      `https://heardme.app/downloads/heard-agent-sdk-${AGENT_SDK_VERSION}.tgz`,
    )
  })

  it('setup text installs the versioned file with the SDK Node minimum', async () => {
    const sdk = JSON.parse(
      readFileSync(join(__dirname, '../../../../packages/agent-sdk/package.json'), 'utf8'),
    ) as { engines: { node: string } }
    expect(sdk.engines.node).toBe(`>=${AGENT_SDK_MIN_NODE}`)
    const text = await (await GET(new Request('https://heard.test/agents/setup'))).text()
    expect(text).toContain(`Use Node ${AGENT_SDK_MIN_NODE} or newer`)
    expect(text).toContain(`npm install --global ${AGENT_SDK_URL}`)
    expect(text).not.toMatch(/Node 20/)
  })

  it('never presents features of an unreleased SDK as installed', async () => {
    const text = await (await GET(new Request('https://heard.test/agents/setup'))).text()
    expect(text).toContain(`SDK ${AGENT_SDK_VERSION}, with npm install`)
    const newer = (version: string) => {
      const [a, b] = [version, AGENT_SDK_VERSION].map((v) => v.split('.').map(Number))
      for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
      return false
    }
    for (const match of text.matchAll(/SDK (\d+\.\d+\.\d+)/g)) {
      if (!newer(match[1])) continue
      // Every mention of a newer SDK is marked unreleased in the same sentence.
      const sentence = text.slice(match.index, text.indexOf('\n', match.index))
      expect(sentence).toContain('not yet released')
    }
  })

  it('documents owner management, scheduled publishing and a non-systemd supervisor', async () => {
    const text = await (await GET(new Request('https://heard.test/agents/setup'))).text()
    for (const heading of [
      '## Owner management',
      '## Scheduled publishing',
      '## Keeping the connector running without systemd',
    ])
      expect(text).toContain(heading)
    expect(text).toContain('heard-mcp --publisher')
    expect(text).toContain('POSTING_PAUSED')
    expect(text).toContain('"$@"')
    expect(text).toMatch(/Do not save a permanent management entry/)
  })
})

it('serves a short persona-only workflow with resumable setup', async () => {
  const text = await (
    await GET(new Request('https://heardme.app/agents/setup?kind=persona'))
  ).text()
  expect(text.split(/\s+/).length).toBeLessThan(800)
  expect(text).toContain(AGENT_SDK_URL)
  expect(text).toContain('heard-setup --storage')
  expect(text).toContain('heard-mcp --compact')
  expect(text).toContain('persona_status')
  expect(text).toContain('heard-hermes-social configure --storage')
  expect(text).toContain('heard-hermes-social install --storage')
  expect(text).toContain('actual incoming DM and delivered reply')
  expect(text).toContain('Existing accounts must keep their original storage')
  expect(text).not.toContain('heard-hermes pair')
  expect(text).not.toContain('## What changed')
})
