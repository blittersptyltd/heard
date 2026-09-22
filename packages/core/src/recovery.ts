import { decodeRecoveryKey } from 'matrix-js-sdk/lib/crypto-api/recovery-key.js'
import type { CryptoApi, CryptoCallbacks } from 'matrix-js-sdk/lib/crypto-api/index.js'
import type { MatrixClient } from 'matrix-js-sdk'

export interface RecoveryStatus {
  /** Secret storage (4S) exists on the account: recovery was set up at some point. */
  secretStorageOnServer: boolean
  /** This device can read secret storage and has cross-signing ready. */
  crossSigningReady: boolean
  /** Server-side key backup version this device is uploading to, if any. */
  activeBackupVersion: string | null
}

export interface RestoreResult {
  imported: number
  total: number
}

/**
 * Holds the secret storage key for the life of the client so the SDK never has to
 * prompt twice. The key is never written anywhere by heard.
 */
export class SecretStorageKeyCache {
  private keys = new Map<string, Uint8Array<ArrayBuffer>>()
  private pending: Uint8Array<ArrayBuffer> | null = null

  /** Offer a decoded key for whatever key id the SDK asks about next. */
  offer(key: Uint8Array<ArrayBuffer>): void {
    this.pending = key
  }

  callbacks(): CryptoCallbacks {
    return {
      getSecretStorageKey: async ({ keys }) => {
        const ids = Object.keys(keys)
        for (const id of ids) {
          const cached = this.keys.get(id)
          if (cached) return [id, cached]
        }
        // Offer the pending key without caching it: the SDK calls cacheSecretStorageKey
        // only once the key is proven right, so a wrong guess never blocks the retry.
        const first = ids[0]
        if (first && this.pending) return [first, this.pending]
        return null
      },
      cacheSecretStorageKey: (keyId, _info, key) => {
        this.keys.set(keyId, key)
      },
    }
  }

  clear(): void {
    this.keys.clear()
    this.pending = null
  }
}

function cryptoOf(client: MatrixClient): CryptoApi {
  const crypto = client.getCrypto()
  if (!crypto) throw new Error('heard: crypto not initialised')
  return crypto
}

export async function recoveryStatus(client: MatrixClient): Promise<RecoveryStatus> {
  const crypto = cryptoOf(client)
  const [secretStorageOnServer, crossSigningReady, activeBackupVersion] = await Promise.all([
    client.secretStorage.hasKey(),
    crypto.isCrossSigningReady(),
    crypto.getActiveSessionBackupVersion(),
  ])
  return { secretStorageOnServer, crossSigningReady, activeBackupVersion }
}

/** True when this device already holds the cross-signing private keys. */
export function hasLocalCrossSigningKeys(status: {
  privateKeysCachedLocally: {
    masterKey: boolean
    selfSigningKey: boolean
    userSigningKey: boolean
  }
}): boolean {
  const keys = status.privateKeysCachedLocally
  return keys.masterKey && keys.selfSigningKey && keys.userSigningKey
}

/**
 * Logout on this homeserver deletes the device, which drops its cross-signing
 * signature. The private keys stay in the crypto store when the same device id
 * is used again. Sign this device with those keys so it is trusted without
 * another approval. No-ops when the keys were never on this device.
 */
export async function ensureOwnDeviceSigned(client: MatrixClient): Promise<void> {
  const crypto = cryptoOf(client)
  const status = await crypto.getCrossSigningStatus()
  if (!hasLocalCrossSigningKeys(status)) return
  const deviceId = client.getDeviceId()
  if (!deviceId) return
  await crypto.crossSignDevice(deviceId)
}

/**
 * First-device setup: secret storage with a fresh random recovery key, a new key
 * backup, and cross-signing. Returns the human-readable recovery key exactly once;
 * the caller shows it and forgets it.
 */
export async function setupRecovery(
  client: MatrixClient,
  cache: SecretStorageKeyCache,
  password: string,
): Promise<string> {
  const crypto = cryptoOf(client)
  let encoded: string | undefined

  await crypto.bootstrapSecretStorage({
    setupNewSecretStorage: true,
    setupNewKeyBackup: true,
    createSecretStorageKey: async () => {
      const generated = await crypto.createRecoveryKeyFromPassphrase()
      encoded = generated.encodedPrivateKey
      cache.offer(generated.privateKey)
      return generated
    },
  })

  const userId = client.getUserId()
  await crypto.bootstrapCrossSigning({
    setupNewCrossSigning: true,
    authUploadDeviceSigningKeys: async (makeRequest) => {
      await makeRequest({
        type: 'm.login.password',
        identifier: { type: 'm.id.user', user: userId },
        password,
      })
    },
  })

  // Creating the backup version does not start uploading keys to it; this does.
  const enabled = await crypto.checkKeyBackupAndEnable()
  if (!enabled) throw new Error('heard: key backup was created but could not be enabled')

  if (!encoded) throw new Error('heard: recovery key was not generated')
  return encoded
}

/**
 * New-device path: unlock secret storage with the recovery key, pull the backup
 * key, restore every backed-up room key, and cross-sign this device.
 */
export async function restoreFromRecoveryKey(
  client: MatrixClient,
  cache: SecretStorageKeyCache,
  encodedRecoveryKey: string,
): Promise<RestoreResult> {
  const crypto = cryptoOf(client)
  cache.offer(decodeRecoveryKey(encodedRecoveryKey.replace(/\s+/g, '')))
  try {
    await crypto.loadSessionBackupPrivateKeyFromSecretStorage()
    const check = await crypto.checkKeyBackupAndEnable()
    if (!check) throw new Error('heard: no key backup on the server for this account')
    const result = await crypto.restoreKeyBackup()
    await crypto.bootstrapCrossSigning({})
    return { imported: result.imported, total: result.total }
  } catch (error) {
    cache.clear()
    throw error
  }
}
