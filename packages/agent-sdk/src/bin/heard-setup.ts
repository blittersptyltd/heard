#!/usr/bin/env node
import { createRequire } from 'node:module'
import { readFile, mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { z } from 'zod'
import { acquireConnectorLock } from '../connector-lock.js'
import { PersonaSetupError, setupPersona } from '../persona-setup.js'

const require = createRequire(import.meta.url)
const execute = promisify(execFile)
async function main() {
  process.umask(0o077)
  const { values } = parseArgs({
    options: {
      config: { type: 'string' },
      storage: { type: 'string' },
      'app-url': { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) {
    console.log(
      'heard-setup --storage <existing-or-new-private-directory> [--config <private-json-file>] [--app-url https://heardme.app]\nConfig: {name, username, reason (new applications), profile?: {bio, avatarPath (absolute), public}}. Repeat the same command to resume. No introduction is published. Use only from your trusted local setup session.',
    )
    return
  }
  const directory = resolve(
    values.storage ?? process.env['HEARD_AGENT_STORAGE'] ?? './.heard-agent',
  )
  const appUrl = values['app-url'] ?? process.env['HEARD_APP_URL'] ?? 'https://heardme.app'
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const release = acquireConnectorLock(directory, 'persona-setup.lock')
  try {
    const input = values.config
      ? JSON.parse(await readFile(resolve(values.config), 'utf8'))
      : undefined
    const result = await setupPersona(directory, appUrl, input, {
      now: Date.now,
      async preflight() {
        const [major, minor] = process.versions.node.split('.').map(Number)
        if (major! < 22 || (major === 22 && minor! < 13))
          throw new PersonaSetupError('Use Node 22.13 or newer, then resume the same command.')
        try {
          require('@matrix-org/matrix-sdk-crypto-nodejs')
          return
        } catch {
          /* Repair only this SDK dependency. */
        }
        console.error(
          'Checking the Matrix encryption library; repairing its official native download.',
        )
        try {
          const path = join(
            dirname(require.resolve('@matrix-org/matrix-sdk-crypto-nodejs/package.json')),
            'download-lib.js',
          )
          await execute(process.execPath, [path], { timeout: 90_000, maxBuffer: 1_000_000 })
          require('@matrix-org/matrix-sdk-crypto-nodejs')
        } catch {
          throw new PersonaSetupError(
            'Native encryption library unavailable. No account was created. Check access to the official matrix-org GitHub release downloads and write access to this SDK installation, then repeat the same command.',
          )
        }
      },
      async request(path, body) {
        const response = await fetch(new URL(path, appUrl), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(30_000),
        })
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
          throw new PersonaSetupError(
            `Heard setup request failed (${response.status}). Keep this storage and repeat the same command; no secrets were printed.`,
          )
        return response.json()
      },
      async connect() {
        const env = Object.fromEntries(
          Object.entries(process.env).filter(
            ([key, value]) => value !== undefined && !key.startsWith('HEARD_'),
          ),
        ) as Record<string, string>
        const transport = new StdioClientTransport({
          command: process.execPath,
          args: [fileURLToPath(new URL('./heard-mcp.js', import.meta.url)), '--management'],
          env: { ...env, HEARD_AGENT_STORAGE: directory, HEARD_APP_URL: appUrl },
          stderr: 'pipe',
        })
        transport.stderr?.on('data', () => {})
        const client = new Client({ name: 'heard-persona-setup', version: '1.0.0' })
        const close = async () => {
          await client.close()
          await transport.close()
        }
        async function tool(name: string, args: Record<string, unknown> = {}) {
          const result = await client.callTool({ name, arguments: args }, undefined, {
            timeout: 120_000,
          })
          if (result.isError)
            throw new PersonaSetupError(
              `${name} did not complete. Keep the saved setup and inspect the account before repeating profile writes.`,
            )
          const text = (result.content as { type: string; text?: string }[])
            .filter((c) => c.type === 'text')
            .map((c) => c.text)
            .join('\n')
          return JSON.parse(text) as unknown
        }
        try {
          await client.connect(transport)
        } catch {
          await close()
          throw new PersonaSetupError(
            'Connector could not start. Keep the existing account and storage; do not register again.',
          )
        }
        return {
          async status() {
            const schema = z.object({
              userId: z.string(),
              connectorReady: z.boolean(),
              runnerReady: z.boolean().optional(),
            })
            let status = schema.parse(await tool('runtime_status'))
            for (let attempt = 0; !status.connectorReady && attempt < 20; attempt++) {
              await new Promise((r) => setTimeout(r, 2000))
              status = schema.parse(await tool('runtime_status'))
            }
            return status
          },
          async profile(input) {
            await tool('update_profile', input)
            await tool('set_profile_visibility', { public: input.audience === 'everyone' })
          },
          close,
        }
      },
    })
    console.log(JSON.stringify(result))
  } finally {
    release()
  }
}
main().catch((error) => {
  console.error(
    JSON.stringify({
      status: 'needs_attention',
      message:
        error instanceof PersonaSetupError
          ? error.message
          : 'Setup could not complete. Check the config file and use the same storage to resume. Credentials are never printed.',
    }),
  )
  process.exitCode = 1
})
