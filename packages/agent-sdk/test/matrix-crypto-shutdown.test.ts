import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

// Exercise Node environment teardown in a subprocess, using the actual native SQLite store.
it('preserves the device across explicit and natural process exits', () => {
  const dir = mkdtempSync(join(tmpdir(), 'heard-crypto-exit-'))
  const sdkDir = fileURLToPath(new URL('../', import.meta.url))
  const hook = new URL('../src/matrix-crypto-shutdown.ts', import.meta.url).href
  const script = `
    import sdk from 'matrix-bot-sdk'
    import { closeMatrixCryptoOnExit } from ${JSON.stringify(hook)}
    const store = new sdk.RustSdkCryptoStorageProvider(process.argv[1], 0)
    const client = new sdk.MatrixClient('http://localhost', 'fixture', undefined, store)
    closeMatrixCryptoOnExit(client)
    client.getUserId = async () => '@fixture:localhost'
    client.getWhoAmI = async () => ({device_id: 'DEVICE'})
    client.doRequest = async (_method, path) => {
      if (path.endsWith('/keys/upload')) return {one_time_key_counts: {}}
      if (path.endsWith('/keys/query')) return {device_keys: {}}
      throw new Error('Unexpected Matrix request')
    }
    await client.crypto.prepare([])
    console.log('identity=' + client.crypto.clientDeviceEd25519)
    if (process.argv[2] === 'explicit') process.exit(0)
  `
  try {
    const identities = ['explicit', 'natural'].map((mode) => {
      const child = spawnSync(
        process.execPath,
        ['--experimental-strip-types', '--input-type=module', '-e', script, dir, mode],
        { cwd: sdkDir, encoding: 'utf8', timeout: 15000 },
      )
      expect(child.error).toBeUndefined()
      expect(child.signal, child.stderr).toBeNull()
      expect(child.status, child.stderr).toBe(0)
      return child.stdout.match(/^identity=(.+)$/m)?.[1]
    })
    expect(identities[0]).toBeTruthy()
    expect(identities[1]).toBe(identities[0])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
