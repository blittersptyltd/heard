import { spawn } from 'node:child_process'
import { access, readFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import type { LocalStore } from './local-store.js'
import { readHermesConnection } from './hermes-pairing.js'

const SERVER = 'heard-integrations'
const markerKey = 'liven-tools-added-v1'
const RETRY_MS = 10 * 60_000
const connectorScript = join(dirname(fileURLToPath(import.meta.url)), 'bin', 'heard-hermes.js')

export type IntegrationTarget = {
  python: string
  source: string
  home: string
  storage: string
  username: string
  appUrl: string
  /** Absent when the connector was configured through environment variables. */
  connection?: string
  script?: string
}
type Entry = { command?: unknown; args?: unknown; enabled?: unknown }

const present = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  )

async function readServers(home: string): Promise<Record<string, Entry>> {
  let text: string
  try {
    text = await readFile(join(home, 'config.yaml'), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw error
  }
  const servers = parse(text)?.mcp_servers
  return servers && typeof servers === 'object' ? servers : {}
}

/** Finds this account's own entry under any name. A copied profile can hold another agent's. */
async function findEntry(servers: Record<string, Entry>, target: IntegrationTarget) {
  for (const [name, entry] of Object.entries(servers)) {
    if (!Array.isArray(entry?.args)) continue
    const args = entry.args.map(String)
    const parts = [String(entry.command ?? ''), ...args]
    if (!args.includes('integrations') || !parts.some((part) => part.includes('heard-hermes')))
      continue
    const flag = args.findIndex((arg) => arg === '--connection' || arg === '--storage')
    const path = args[flag + 1]
    if (flag < 0 || !path) continue
    const mine =
      [target.connection, target.storage].some((own) => own && resolve(own) === resolve(path)) ||
      (args[flag] === '--connection' &&
        (await readHermesConnection(path).then(
          (saved) => saved.username === target.username,
          () => false,
        )))
    if (!mine) continue
    const files = await Promise.all(parts.filter((part) => isAbsolute(part)).map(present))
    return { name, enabled: entry.enabled !== false, working: files.every(Boolean) }
  }
  return undefined
}

// Hermes validates, probes and saves the entry itself, so its config format stays its own.
const HERMES_CLI = `import sys
sys.path.insert(0, sys.argv.pop(1))
from hermes_cli.main import main
sys.exit(main())`

function hermesAdd(
  target: IntegrationTarget,
  name: string,
  replace: boolean,
  signal?: AbortSignal,
) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('HEARD_')),
  )
  return new Promise<void>((accept, reject) => {
    const child = spawn(
      target.python,
      [
        '-I',
        '-c',
        HERMES_CLI,
        target.source,
        // Without this, Hermes redirects a root home to whichever profile is active.
        ...(basename(dirname(target.home)) === 'profiles' ? [] : ['-p', 'default']),
        'mcp',
        'add',
        name,
        '--command',
        process.execPath,
        '--args',
        target.script ?? connectorScript,
        'integrations',
        ...(target.connection
          ? ['--connection', target.connection]
          : ['--storage', target.storage, '--home', target.home]),
      ],
      {
        env: { ...env, HERMES_HOME: target.home },
        stdio: ['pipe', 'ignore', 'ignore'],
        timeout: 60_000,
        signal,
      },
    )
    child.on('error', reject)
    child.on('close', () => accept())
    child.stdin.on('error', () => {})
    // Blank answers take Hermes's defaults: enable the tools, never save a failed connection.
    child.stdin.end((replace ? 'y\n' : '') + '\n\n')
  })
}

/**
 * Gives a linked character's Direct Chat its integration tools. Runs after each successful
 * character refresh, so linking in Heard is enough. Removing or disabling the entry is respected.
 */
export function integrationSetup(
  store: Pick<LocalStore, 'get' | 'set'>,
  target: IntegrationTarget,
  signal?: AbortSignal,
  now: () => number = Date.now,
) {
  let retryAt = 0
  return async (character: string) => {
    if (
      !/^hm_[a-f0-9]{20}$/.test(target.username) ||
      new URL(target.appUrl).origin !== 'https://heardme.app' ||
      now() < retryAt
    )
      return
    try {
      const servers = await readServers(target.home)
      const existing = await findEntry(servers, target)
      if (existing && (existing.working || !existing.enabled)) {
        store.set(markerKey, character)
        return
      }
      if (!existing && store.get<string>(markerKey) === character) return
      if (!existing && servers[SERVER])
        throw new Error(`Another Hermes MCP server is already named ${SERVER}`)
      await hermesAdd(target, existing?.name ?? SERVER, Boolean(existing), signal)
      const saved = await findEntry(await readServers(target.home), target)
      if (!saved?.working || !saved.enabled)
        throw new Error('Hermes did not save the integration tools')
      store.set(markerKey, character)
      console.log('Liven tools added to this Hermes profile.')
    } catch (error) {
      if (signal?.aborted) return
      retryAt = now() + RETRY_MS
      console.error(
        `Could not add Liven tools to Hermes: ${error instanceof Error ? error.message : 'unknown error'}. The connector will retry.`,
      )
    }
  }
}
