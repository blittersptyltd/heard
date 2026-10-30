import { createHash } from 'node:crypto'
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
    const text = await (await GET()).text()
    expect(text).toContain(`Use Node ${AGENT_SDK_MIN_NODE} or newer`)
    expect(text).toContain(`npm install --global ${AGENT_SDK_URL}`)
    expect(text).not.toMatch(/Node 20/)
  })
})
