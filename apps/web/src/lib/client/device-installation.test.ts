import { describe, expect, it } from 'vitest'
import {
  deferVerification,
  forgetInstallationsForUser,
  installationBlob,
  isVerificationDeferred,
  loadInstallation,
  restoreInstallationBlob,
  routeAfterLogin,
  saveInstallation,
} from './device-installation'

function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => {
      map.delete(key)
    },
    setItem: (key, value) => {
      map.set(key, value)
    },
  }
}

const server = 'https://heardme.app'
const ada = {
  homeserverUrl: server,
  username: 'Ada',
  userId: '@ada:heardme.app',
  deviceId: 'PHONE',
}

describe('device installation', () => {
  it('remembers a device across sign-out, which only clears the session elsewhere', () => {
    const storage = memoryStorage()
    saveInstallation(storage, ada)
    expect(loadInstallation(storage, server, 'ada')?.deviceId).toBe('PHONE')
    expect(loadInstallation(storage, server, 'bob')).toBeNull()
    expect(loadInstallation(storage, 'http://localhost:6167', 'ada')).toBeNull()
  })

  it('keeps a skip on the same device and drops it when the device id changes', () => {
    const storage = memoryStorage()
    saveInstallation(storage, ada)
    deferVerification(storage, ada.userId, ada.deviceId)
    expect(isVerificationDeferred(storage, ada.userId, ada.deviceId)).toBe(true)

    saveInstallation(storage, ada)
    expect(isVerificationDeferred(storage, ada.userId, 'PHONE')).toBe(true)

    saveInstallation(storage, { ...ada, deviceId: 'NEWPHONE' })
    expect(isVerificationDeferred(storage, ada.userId, 'PHONE')).toBe(false)
    expect(isVerificationDeferred(storage, ada.userId, 'NEWPHONE')).toBe(false)
  })

  it('does not defer a different device on the same account', () => {
    const storage = memoryStorage()
    saveInstallation(storage, ada)
    saveInstallation(storage, {
      ...ada,
      username: 'ada-other',
      userId: '@ada:heardme.app',
      deviceId: 'LAPTOP',
    })
    deferVerification(storage, ada.userId, 'PHONE')
    expect(isVerificationDeferred(storage, ada.userId, 'LAPTOP')).toBe(false)
  })

  it('forgets the installation when the account is deleted', () => {
    const storage = memoryStorage()
    saveInstallation(storage, ada)
    forgetInstallationsForUser(storage, ada.userId)
    expect(loadInstallation(storage, server, 'ada')).toBeNull()
  })

  it('restores a wiped localStorage copy from the IndexedDB mirror', () => {
    const kept = memoryStorage()
    saveInstallation(kept, ada)
    deferVerification(kept, ada.userId, ada.deviceId)
    const wiped = memoryStorage()
    restoreInstallationBlob(wiped, installationBlob(kept))
    expect(loadInstallation(wiped, server, 'ada')?.deviceId).toBe('PHONE')
    expect(isVerificationDeferred(wiped, ada.userId, 'PHONE')).toBe(true)
    restoreInstallationBlob(wiped, '{"nope":true}')
    expect(loadInstallation(wiped, server, 'ada')?.deviceId).toBe('PHONE')
  })

  it('ignores a corrupt mirror and treats the browser as new', () => {
    const storage = memoryStorage()
    restoreInstallationBlob(storage, '{')
    expect(loadInstallation(storage, server, 'ada')).toBeNull()
  })
})

describe('routeAfterLogin', () => {
  const ready = { secretStorageOnServer: true, crossSigningReady: true }
  const unverified = { secretStorageOnServer: true, crossSigningReady: false }
  const noRecovery = { secretStorageOnServer: false, crossSigningReady: false }

  it('sends a genuinely new unverified device to approve', () => {
    expect(routeAfterLogin(unverified, false)).toBe('/device/approve')
  })

  it('sends a device that already has cross-signing home', () => {
    expect(routeAfterLogin(ready, false)).toBe('/home')
    expect(routeAfterLogin(ready, true)).toBe('/home')
  })

  it('sends a skipped device home without treating that as verified', () => {
    expect(routeAfterLogin(unverified, true)).toBe('/home')
  })

  it('sends an account that has never set up recovery home', () => {
    expect(routeAfterLogin(noRecovery, false)).toBe('/home')
  })
})
