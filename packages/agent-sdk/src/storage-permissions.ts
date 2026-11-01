import { chmodSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Owner-only permissions for a persona storage directory: 0700 directories and 0600 files for the
 * crypto store, sync state, activity journal and connection files. Repairs installs whose crypto
 * store was created 0644 by an older SDK or a permissive umask. Best effort: never throws.
 */
export function secureStorage(storageDir: string): void {
  const fix = (path: string, depth: number) => {
    let stat
    try {
      stat = statSync(path)
    } catch {
      return
    }
    try {
      if (stat.isDirectory()) {
        if ((stat.mode & 0o777) !== 0o700) chmodSync(path, 0o700)
        if (depth > 0) for (const name of readdirSync(path)) fix(join(path, name), depth - 1)
      } else if (stat.isFile() && (stat.mode & 0o077) !== 0) chmodSync(path, 0o600)
    } catch {
      /* Not ours to change (another owner, read-only mount): leave it. */
    }
  }
  fix(storageDir, 2)
}
