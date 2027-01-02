import { describe, expect, it, vi } from 'vitest'
import type { MatrixClient } from '../../../../../packages/core/node_modules/matrix-js-sdk'
import { encodeRecoveryKey } from '../../../../../packages/core/node_modules/matrix-js-sdk/lib/crypto-api/recovery-key.js'
import { matchesRecoveryKey } from './message-passkey'

describe('validating a message recovery key without modifying Matrix', () => {
  const encoded = encodeRecoveryKey(new Uint8Array(32).fill(42))!
  function fixture(mac = 'fixture') {
    const checkKey = vi.fn(
      async (key: Uint8Array) => key.length === 32 && key.every((byte) => byte === 42),
    )
    const matrix = {
      secretStorage: { getKey: async () => ['current', { mac, iv: 'iv' }], checkKey },
    } as unknown as MatrixClient
    return { matrix, checkKey }
  }

  it('requires the current key and clears temporary bytes', async () => {
    const { matrix, checkKey } = fixture()
    expect(await matchesRecoveryKey(matrix, 'current', encoded)).toBe(true)
    expect(checkKey.mock.calls[0]?.[0].every((byte) => byte === 0)).toBe(true)
    expect(
      await matchesRecoveryKey(matrix, 'current', encodeRecoveryKey(new Uint8Array(32).fill(41))!),
    ).toBe(false)
  })
  it('rejects a rotated key or missing integrity metadata before checking the key', async () => {
    const valid = fixture(),
      missing = fixture('')
    expect(await matchesRecoveryKey(valid.matrix, 'old', encoded)).toBe(false)
    expect(await matchesRecoveryKey(missing.matrix, 'current', encoded)).toBe(false)
    expect(valid.checkKey).not.toHaveBeenCalled()
    expect(missing.checkKey).not.toHaveBeenCalled()
  })
})
