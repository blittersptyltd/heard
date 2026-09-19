/**
 * The freshly generated recovery key lives in sessionStorage only until the person
 * confirms they saved it. It is cleared on acknowledgement and dies with the tab.
 */
const KEY = 'heard.recovery-key.pending'

export function setPendingRecoveryKey(value: string): void {
  try {
    window.sessionStorage.setItem(KEY, value)
  } catch {
    // ignore
  }
}

export function takePendingRecoveryKey(): string | null {
  try {
    return window.sessionStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function clearPendingRecoveryKey(): void {
  try {
    window.sessionStorage.removeItem(KEY)
  } catch {
    // ignore
  }
}
