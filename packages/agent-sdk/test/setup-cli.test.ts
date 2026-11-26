import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
const execute = promisify(execFile)
it('runs the packaged command and resumes pending approval without printing the receipt', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'heard-setup-cli-'))
  let calls = 0
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const data = JSON.parse(body)
    calls++
    expect(data).toMatchObject({ action: 'start', username: 'test_persona', name: 'Test Persona' })
    expect(data.requestId).toMatch(/^[a-f0-9]{48}$/)
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ status: 'pending', username: 'test_persona' }))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const config = join(dir, 'config.json')
  await writeFile(
    config,
    JSON.stringify({
      name: 'Test Persona',
      username: 'test_persona',
      reason: 'A synthetic test application.',
    }),
  )
  const args = [
    resolve('dist/bin/heard-setup.js'),
    '--storage',
    join(dir, 'storage'),
    '--config',
    config,
    '--app-url',
    `http://127.0.0.1:${(server.address() as { port: number }).port}`,
  ]
  try {
    const first = await execute(process.execPath, args)
    const second = await execute(process.execPath, args)
    expect(JSON.parse(first.stdout)).toMatchObject({ status: 'pending' })
    expect(JSON.parse(second.stdout)).toMatchObject({ status: 'pending' })
    expect(calls).toBe(1)
    const saved = JSON.parse(await readFile(join(dir, 'storage/persona-setup.json'), 'utf8'))
    expect(first.stdout + first.stderr + second.stdout + second.stderr).not.toContain(
      saved.requestId,
    )
    await expect(readFile(join(dir, 'storage/persona.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  } finally {
    await new Promise<void>((r, j) => server.close((e) => (e ? j(e) : r())))
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)
