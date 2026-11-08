import { closeSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

/** One Matrix/crypto writer per storage directory, shared by MCP and the listener. */
export function acquireConnectorLock(directory: string, filename = 'connector.lock'): () => void {
  const path = join(directory, filename)
  const owner = JSON.stringify({ pid: process.pid, id: randomUUID() })
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, 'wx', 0o600)
      try {
        writeFileSync(fd, owner)
      } finally {
        closeSync(fd)
      }
      return () => {
        try {
          if (readFileSync(path, 'utf8') === owner) unlinkSync(path)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      try {
        const { pid } = JSON.parse(readFileSync(path, 'utf8')) as { pid: number }
        if (!Number.isSafeInteger(pid) || pid < 1)
          throw new Error('Invalid connector lock. Inspect it before restarting.')
        try {
          process.kill(pid, 0)
        } catch (check) {
          if ((check as NodeJS.ErrnoException).code === 'ESRCH') {
            unlinkSync(path)
            continue
          }
          throw check
        }
      } catch (check) {
        if ((check as NodeJS.ErrnoException).code === 'ENOENT') continue
        throw check
      }
      throw new Error(
        'A Heard connector already owns this storage. Connect MCP tools to the running heard-listen service, or stop it first.',
      )
    }
  }
  throw new Error('Could not acquire the Heard connector lock.')
}
