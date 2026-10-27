import { ClientEvent, type MatrixClient, type MatrixEvent } from 'matrix-js-sdk'

/** To-device message a new device sends to the person's other devices. */
export const DEVICE_REQUEST_TYPE = 'au.heard.device.request'
/** Olm-encrypted to-device message carrying the secrets bundle back. */
export const DEVICE_SECRETS_TYPE = 'au.heard.device.secrets'

export interface DeviceRequest {
  deviceId: string
  displayName: string
  ts: number
}

export interface DeviceSummary {
  deviceId: string
  displayName: string | null
  lastSeenTs: number | null
  lastSeenIp: string | null
  current: boolean
  verified: boolean
}

/** Every device on the account with its cross-signing status. */
export async function listDevices(client: MatrixClient): Promise<DeviceSummary[]> {
  const me = client.getUserId() ?? ''
  const crypto = client.getCrypto()
  const { devices } = await client.getDevices()
  const out: DeviceSummary[] = []
  for (const d of devices) {
    const status = crypto
      ? await crypto.getDeviceVerificationStatus(me, d.device_id).catch(() => null)
      : null
    out.push({
      deviceId: d.device_id,
      displayName: d.display_name ?? null,
      lastSeenTs: d.last_seen_ts ?? null,
      lastSeenIp: d.last_seen_ip ?? null,
      current: d.device_id === client.getDeviceId(),
      verified: status?.crossSigningVerified ?? false,
    })
  }
  return out.sort(
    (a, b) => Number(b.current) - Number(a.current) || (b.lastSeenTs ?? 0) - (a.lastSeenTs ?? 0),
  )
}

/** Signs another device out. Needs the password (user-interactive auth). */
export async function signOutDevice(
  client: MatrixClient,
  deviceId: string,
  password: string,
): Promise<void> {
  const me = client.getUserId() ?? ''
  await client.deleteDevice(deviceId, {
    type: 'm.login.password',
    identifier: { type: 'm.id.user', user: me },
    password,
  })
}

/** Old devices call this: hands back the requests that arrive, with an unsubscribe. */
export function watchDeviceRequests(
  client: MatrixClient,
  onRequest: (request: DeviceRequest) => void,
): () => void {
  const me = client.getUserId()
  const onEvent = (event: MatrixEvent): void => {
    if (event.getType() !== DEVICE_REQUEST_TYPE || event.getSender() !== me) return
    const content = event.getContent<Partial<DeviceRequest>>()
    if (typeof content.deviceId !== 'string' || content.deviceId === client.getDeviceId()) return
    const ts = content.ts
    if (
      typeof ts !== 'number' ||
      !Number.isFinite(ts) ||
      ts > Date.now() + 60_000 ||
      ts <= Date.now() - 10 * 60_000 ||
      content.deviceId.length > 255
    )
      return
    onRequest({
      deviceId: content.deviceId,
      displayName:
        typeof content.displayName === 'string'
          ? content.displayName.slice(0, 255)
          : 'Unknown device',
      ts,
    })
  }
  client.on(ClientEvent.ToDeviceEvent, onEvent)
  return () => client.off(ClientEvent.ToDeviceEvent, onEvent)
}

/**
 * Old device approves: cross-signs the new device and sends it the secrets bundle
 * (cross-signing private keys and the backup key), Olm-encrypted to that device only.
 */
export async function approveDevice(client: MatrixClient, deviceId: string): Promise<void> {
  const crypto = client.getCrypto()
  const me = client.getUserId() ?? ''
  if (!crypto?.exportSecretsBundle) throw new Error('heard: this SDK cannot export secrets')
  await crypto.crossSignDevice(deviceId)
  const bundle = await crypto.exportSecretsBundle()
  await client.encryptAndSendToDevice(DEVICE_SECRETS_TYPE, [{ userId: me, deviceId }], { bundle })
}

/**
 * New device: asks the person's other devices for approval and waits for the
 * secrets. Once they arrive it holds the cross-signing keys, signs itself, and
 * restores history from backup. Rejects on timeout; the recovery key is the fallback.
 */
export async function requestDeviceApproval(
  client: MatrixClient,
  displayName: string,
  timeoutMs = 10 * 60 * 1000,
): Promise<{ imported: number }> {
  const me = client.getUserId() ?? ''
  const crypto = client.getCrypto()
  if (!crypto?.importSecretsBundle) throw new Error('heard: this SDK cannot import secrets')

  const secrets = new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off(ClientEvent.ToDeviceEvent, onEvent)
      reject(new Error('heard: no device approved this one in time'))
    }, timeoutMs)
    const onEvent = (event: MatrixEvent): void => {
      if (
        event.getType() !== DEVICE_SECRETS_TYPE ||
        event.getSender() !== me ||
        !event.isEncrypted()
      )
        return
      const bundle = event.getContent<{ bundle?: Record<string, unknown> }>().bundle
      if (!bundle) return
      clearTimeout(timer)
      client.off(ClientEvent.ToDeviceEvent, onEvent)
      resolve(bundle)
    }
    client.on(ClientEvent.ToDeviceEvent, onEvent)
  })

  const request: DeviceRequest = {
    deviceId: client.getDeviceId() ?? '',
    displayName,
    ts: Date.now(),
  }
  await client.sendToDevice(
    DEVICE_REQUEST_TYPE,
    new Map([[me, new Map([['*', request as never]])]]),
  )

  const bundle = await secrets
  await crypto.importSecretsBundle(bundle as never)
  // The approving device already cross-signed us; with the private keys imported we
  // can also sign ourselves, without touching secret storage (no recovery key here).
  await crypto.crossSignDevice(client.getDeviceId() ?? '').catch(() => undefined)
  const check = await crypto.checkKeyBackupAndEnable()
  if (!check) return { imported: 0 }
  const result = await crypto.restoreKeyBackup()
  // The other device may still be uploading recent keys; pick them up over the next while.
  void (async () => {
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 5000))
      await crypto.restoreKeyBackup().catch(() => undefined)
    }
  })()
  return { imported: result.imported }
}
