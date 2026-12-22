// Use the checked-in previous release with the same runtime and dependencies.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const root = fileURLToPath(new URL('../../', import.meta.url))
const staging = mkdtempSync(join(tmpdir(), 'heard-baseline-'))
process.on('exit', () => rmSync(staging, { recursive: true, force: true }))
execFileSync('tar', [
  '-xzf',
  join(root, 'apps/web/public/downloads/heard-agent-sdk-0.3.59.tgz'),
  '-C',
  staging,
  'package/dist',
  'package/package.json',
])
symlinkSync(join(root, 'packages/agent-sdk/node_modules'), join(staging, 'node_modules'), 'dir')
const load = (name) => import(pathToFileURL(join(staging, 'package/dist', name + '.js')))
export const { AgentActivity } = await load('activity')
export const { HermesDesktopSync } = await load('hermes-desktop-sync')
export const { AgentRuntime } = await load('runtime')
