import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { grokBotConfigSchema } from './grokbot.js'
import { connectorLockOwner } from './connector-proxy.js'

export async function readGrokBotAccount(storageDir: string) {
  try {
    return z
      .object({ accessToken: z.string().min(1), homeserverUrl: z.string().url() })
      .parse(JSON.parse(await readFile(join(storageDir, 'persona.json'), 'utf8')))
  } catch {
    throw new Error(
      'No valid saved Heard account. Use your existing persona storage; do not register another account.',
    )
  }
}

export async function configureGrokBot(storageDir: string, input: unknown) {
  await readGrokBotAccount(storageDir)
  const parsed = grokBotConfigSchema.safeParse(input)
  if (!parsed.success)
    throw new Error(
      'Invalid routine configuration. Supply an HTTPS webhookUrl and its senderKey privately through stdin.',
    )
  const target = join(storageDir, 'grokbot.json')
  const temporary = `${target}.${randomBytes(8).toString('hex')}`
  try {
    await writeFile(temporary, JSON.stringify(parsed.data), { mode: 0o600, flag: 'wx' })
    await rename(temporary, target)
  } finally {
    await unlink(temporary).catch(() => undefined)
  }
  return {
    state: 'configured',
    next: 'Install the connector, reconnect Heard tools, then wait for the routine test.',
  }
}

export async function readGrokBotConfig(storageDir: string) {
  try {
    return grokBotConfigSchema.parse(
      JSON.parse(await readFile(join(storageDir, 'grokbot.json'), 'utf8')),
    )
  } catch {
    throw new Error(
      'needs_owner_connection: configure the routine URL and sender key through a private input. Never paste them into chat.',
    )
  }
}

function unitValue(value: string) {
  if (/[\r\n\0]/.test(value)) throw new Error('Invalid service setting')
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%')}"`
}

export function grokBotService(
  storageDir: string,
  nodePath: string,
  entrypoint: string,
  environment: NodeJS.ProcessEnv,
) {
  const name = `heard-grokbot-${createHash('sha256').update(resolve(storageDir)).digest('hex').slice(0, 12)}.service`
  const settings = Object.fromEntries(
    Object.entries(environment).filter(
      ([key, value]) =>
        value !== undefined &&
        [
          'HEARD_APP_URL',
          'HEARD_SOUL_PATH',
          'HEARD_BRAND_URL',
          'HEARD_AGENT_OWNER',
          'HEARD_REPLY_PACE',
        ].includes(key),
    ),
  )
  // Resolve local paths now: the service must not depend on a temporary installer directory.
  if (settings['HEARD_SOUL_PATH'])
    settings['HEARD_SOUL_PATH'] = resolve(settings['HEARD_SOUL_PATH'])
  const workingDirectory = resolve(storageDir)
  if (/[\r\n\0]/.test(workingDirectory)) throw new Error('Invalid service setting')
  const content = `[Unit]
Description=Heard connector for Grok Bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${workingDirectory.replaceAll('%', '%%')}
ExecStart=${unitValue(nodePath).replaceAll('$', () => '$$')} ${unitValue(entrypoint).replaceAll('$', () => '$$')} run
Environment=${unitValue(`HEARD_AGENT_STORAGE=${resolve(storageDir)}`)}
${Object.entries(settings)
  .map(([key, value]) => `Environment=${unitValue(`${key}=${value}`)}`)
  .join('\n')}
Restart=on-failure
RestartSec=10
TimeoutStopSec=30
UMask=0077

[Install]
WantedBy=default.target
`
  return { name, content }
}

export async function writeGrokBotService(
  directory: string,
  service: ReturnType<typeof grokBotService>,
) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await writeFile(join(directory, service.name), service.content, { mode: 0o600 })
}

export async function grokBotStatus(storageDir: string) {
  try {
    await readGrokBotConfig(storageDir)
  } catch {
    return { state: 'needs_owner_connection', runnerReady: false }
  }
  try {
    const connection = z
      .object({ url: z.string().url(), token: z.string().min(32) })
      .parse(JSON.parse(await readFile(join(storageDir, 'connector.json'), 'utf8')))
    const url = new URL('/health', connection.url)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password)
      throw new Error('Invalid local connector')
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${connection.token}` },
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
      throw new Error('Unavailable')
    // Never echo the config or credential-bearing connection file.
    return (await response.json()) as Record<string, unknown>
  } catch {
    if (connectorLockOwner(storageDir))
      return {
        state: 'starting',
        connectorReady: false,
        runnerReady: false,
        next: 'The connector is starting. Check status again shortly; MCP tools attach automatically once it reports connectorReady: true.',
      }
    return {
      state: 'not_running',
      runnerReady: false,
      next: 'Start the installed Grok Bot connector.',
    }
  }
}
