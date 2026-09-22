/**
 * The Matrix device this browser already uses.
 *
 * Password login mints a new device unless `device_id` is sent. Cross-signing
 * keys live in that device's crypto store, so a new id is unverified and
 * `nextStepAfterLogin` opens "Approve this device" again. Sign-out clears the
 * access token (`heard.session`) but must keep this record.
 *
 * The record is mirrored to IndexedDB. Safari can drop localStorage and
 * IndexedDB separately; either copy is enough to recognise this installation.
 * A different browser has neither, so it still gets a new device and the gate.
 */

const LOCAL_KEY = 'heard.installation.v1'
const DB_NAME = 'heard-installation'
const DB_STORE = 'kv'
const DB_KEY = 'v1'

export interface DeviceInstallation {
  homeserverUrl: string
  username: string
  userId: string
  deviceId: string
  /** "Skip for now" on this device. Home still shows the reminder. */
  verificationDeferred: boolean
}

type StoreShape = Record<string, DeviceInstallation>

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase()
}

function mapKey(homeserverUrl: string, username: string): string {
  return `${homeserverUrl}\n${normalizeUsername(username)}`
}

function readAll(storage: Storage): StoreShape {
  try {
    const raw = storage.getItem(LOCAL_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    return parsed as StoreShape
  } catch {
    return {}
  }
}

function writeAll(storage: Storage, all: StoreShape): void {
  storage.setItem(LOCAL_KEY, JSON.stringify(all))
}

export function loadInstallation(
  storage: Storage,
  homeserverUrl: string,
  username: string,
): DeviceInstallation | null {
  const record = readAll(storage)[mapKey(homeserverUrl, username)]
  if (!record || typeof record.deviceId !== 'string' || !record.deviceId) return null
  if (typeof record.userId !== 'string' || !record.userId) return null
  return {
    homeserverUrl: record.homeserverUrl,
    username: normalizeUsername(record.username || username),
    userId: record.userId,
    deviceId: record.deviceId,
    verificationDeferred: record.verificationDeferred === true,
  }
}

/**
 * Remember a device after a successful login. A new device id drops any previous
 * "skip" — that choice belonged to the device the person actually skipped.
 */
export function saveInstallation(
  storage: Storage,
  record: {
    homeserverUrl: string
    username: string
    userId: string
    deviceId: string
  },
): void {
  const all = readAll(storage)
  const key = mapKey(record.homeserverUrl, record.username)
  const existing = all[key]
  const sameDevice = existing?.deviceId === record.deviceId && existing.userId === record.userId
  all[key] = {
    homeserverUrl: record.homeserverUrl,
    username: normalizeUsername(record.username),
    userId: record.userId,
    deviceId: record.deviceId,
    verificationDeferred: sameDevice && existing ? existing.verificationDeferred : false,
  }
  writeAll(storage, all)
}

export function deferVerification(storage: Storage, userId: string, deviceId: string): void {
  const all = readAll(storage)
  let changed = false
  for (const record of Object.values(all)) {
    if (record.userId === userId && record.deviceId === deviceId && !record.verificationDeferred) {
      record.verificationDeferred = true
      changed = true
    }
  }
  if (changed) writeAll(storage, all)
}

export function isVerificationDeferred(
  storage: Storage,
  userId: string,
  deviceId: string,
): boolean {
  return Object.values(readAll(storage)).some(
    (record) =>
      record.userId === userId &&
      record.deviceId === deviceId &&
      record.verificationDeferred === true,
  )
}

export function forgetInstallationsForUser(storage: Storage, userId: string): void {
  const all = readAll(storage)
  let changed = false
  for (const [key, record] of Object.entries(all)) {
    if (record.userId === userId) {
      delete all[key]
      changed = true
    }
  }
  if (changed) writeAll(storage, all)
}

/**
 * Where a password login goes. Cross-signing stays false after "Skip for now",
 * so the skip has to be remembered or the gate returns on the next login.
 * A device that was never deferred still has to be approved or unlocked.
 */
export function routeAfterLogin(
  status: { secretStorageOnServer: boolean; crossSigningReady: boolean },
  verificationDeferred: boolean,
): '/home' | '/device/approve' {
  if (status.secretStorageOnServer && !status.crossSigningReady && !verificationDeferred) {
    return '/device/approve'
  }
  return '/home'
}

/** If localStorage was cleared, put the IndexedDB copy back before reading it. */
export function restoreInstallationBlob(storage: Storage, blob: string | null): void {
  if (storage.getItem(LOCAL_KEY)) return
  if (!blob) return
  try {
    const parsed = JSON.parse(blob) as unknown
    if (!parsed || typeof parsed !== 'object') return
    storage.setItem(LOCAL_KEY, blob)
  } catch {
    // Corrupt mirror: treat this browser as a new device.
  }
}

export function installationBlob(storage: Storage): string {
  return storage.getItem(LOCAL_KEY) ?? '{}'
}

function browserStorage(): Storage {
  return window.localStorage
}

export async function recallDeviceId(
  homeserverUrl: string,
  username: string,
): Promise<string | undefined> {
  try {
    const storage = browserStorage()
    if (!storage.getItem(LOCAL_KEY)) {
      const blob = await readMirroredJson().catch(() => null)
      restoreInstallationBlob(storage, blob)
    }
    return loadInstallation(storage, homeserverUrl, username)?.deviceId
  } catch {
    // Storage blocked: log in as a new device. The approve screen is the safe path.
    return undefined
  }
}

export async function rememberDevice(
  homeserverUrl: string,
  username: string,
  session: { userId: string; deviceId: string },
): Promise<void> {
  try {
    const storage = browserStorage()
    saveInstallation(storage, {
      homeserverUrl,
      username,
      userId: session.userId,
      deviceId: session.deviceId,
    })
    await mirrorLocalStorage(storage)
  } catch {
    // Login already succeeded. The next password login may look like a new device.
  }
}

export async function deferDeviceVerification(userId: string, deviceId: string): Promise<void> {
  const storage = browserStorage()
  deferVerification(storage, userId, deviceId)
  await mirrorLocalStorage(storage)
}

export async function forgetDeviceInstallation(userId: string): Promise<void> {
  const storage = browserStorage()
  forgetInstallationsForUser(storage, userId)
  await mirrorLocalStorage(storage)
}

async function mirrorLocalStorage(storage: Storage): Promise<void> {
  await mirrorJson(installationBlob(storage)).catch(() => undefined)
}

/**
 * Ask the browser to keep IndexedDB (the crypto store) across visits.
 * iOS otherwise may evict it; a reused device id with an empty store is
 * unverified again. Best-effort, and most likely to stick during a login tap.
 */
export function requestPersistentStorage(): void {
  try {
    const persist = navigator.storage?.persist?.bind(navigator.storage)
    if (!persist) return
    void persist().catch(() => undefined)
  } catch {
    // Private mode or an older browser: login still works.
  }
}

function readMirroredJson(): Promise<string | null> {
  return openStore('readonly', (store) => store.get(DB_KEY)).then((value) =>
    typeof value === 'string' ? value : null,
  )
}

function mirrorJson(json: string): Promise<void> {
  return openStore('readwrite', (store) => store.put(json, DB_KEY)).then(() => undefined)
}

function openStore(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('indexedDB unavailable'))
      return
    }
    let open: IDBOpenDBRequest
    try {
      open = indexedDB.open(DB_NAME, 1)
    } catch (error) {
      reject(error)
      return
    }
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(DB_STORE)) open.result.createObjectStore(DB_STORE)
    }
    open.onerror = () => reject(open.error ?? new Error('indexedDB open failed'))
    open.onsuccess = () => {
      const db = open.result
      let tx: IDBTransaction
      try {
        tx = db.transaction(DB_STORE, mode)
      } catch (error) {
        db.close()
        reject(error)
        return
      }
      const request = run(tx.objectStore(DB_STORE))
      request.onerror = () => {
        db.close()
        reject(request.error ?? new Error('indexedDB request failed'))
      }
      tx.oncomplete = () => {
        db.close()
        resolve(request.result)
      }
      tx.onerror = () => {
        db.close()
        reject(tx.error ?? new Error('indexedDB transaction failed'))
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error ?? new Error('indexedDB transaction aborted'))
      }
    }
  })
}
