import { createHash, createHmac, randomBytes } from 'node:crypto'
import { link, readFile, realpath, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Publish an opaque profile identity. Atomic installation handles simultaneous connector starts. */
export async function hermesIdentity(home: string) {
  const canonical = await realpath(home)
  const key = join(canonical, '.heard-profile-id')
  let secret: Buffer
  try {
    secret = await readFile(key)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    const temporary = key + '.' + randomBytes(12).toString('hex')
    await writeFile(temporary, randomBytes(32), { flag: 'wx', mode: 0o600 })
    try {
      await link(temporary, key)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    } finally {
      await unlink(temporary)
    }
    secret = await readFile(key)
  }
  if (secret.length !== 32) throw new Error('Invalid Heard profile identity')
  return createHmac('sha256', secret)
    .update('heard/hermes/v1/' + canonical)
    .digest('hex')
}
export function grokIdentity(config: { webhookUrl: string; senderKey: string }) {
  return createHmac('sha256', config.senderKey)
    .update('heard/grokbot/v1/' + new URL(config.webhookUrl).href)
    .digest('hex')
}
export async function reportHarnessIdentity(
  appUrl: string,
  token: string,
  owner: string | undefined,
  harness: 'hermes' | 'grokbot',
  identity: string,
) {
  const result = await fetch(new URL('/api/agents/harness-identity', appUrl), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      owner,
      harness,
      fingerprint: createHash('sha256').update(identity).digest('hex'),
    }),
  })
  if (!result.ok) throw new Error('Could not register Heard connector identity')
}
/** Registration retries independently of the messaging loop. */
export function startIdentityReport(report: () => Promise<void>) {
  let timer: NodeJS.Timeout | undefined
  let stopped = false
  const attempt = async () => {
    try {
      await report()
    } catch {
      if (!stopped) timer = setTimeout(attempt, 60000).unref()
    }
  }
  void attempt()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
