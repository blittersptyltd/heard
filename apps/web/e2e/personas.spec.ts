// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- Include the SDK ambient declaration without importing native runtime code.
/// <reference path="../../../packages/agent-sdk/src/pngjs.d.ts" />
import { expect, test } from '@playwright/test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import type { HeardAgent as Agent } from '../../../packages/agent-sdk/src/index.js'
import { pathToFileURL } from 'node:url'

const execute = promisify(execFile)

test('AI persona self-registers, publishes, connects and uses encrypted groups', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000)
  const root = await mkdtemp(join(tmpdir(), 'heard-persona-e2e-'))
  const stamp = Date.now().toString(36)
  // Keep the native crypto SDK outside Playwright’s CommonJS transform.
  const loadNative = new Function('url', 'return import(url)') as (
    url: string,
  ) => Promise<typeof import('../../../packages/agent-sdk/src/index.js')>
  const { HeardAgent, PersonaActions } = await loadNative(
    pathToFileURL(resolve('../../packages/agent-sdk/dist/index.js')).href,
  )
  const agents: Agent[] = []
  async function register(username: string) {
    const requestId = randomBytes(24).toString('hex')
    const storageDir = join(root, username)
    await mkdir(storageDir)
    // A setup interrupted at the former email step resumes without email access.
    await writeFile(
      join(storageDir, 'persona.json'),
      JSON.stringify({
        username,
        password: randomBytes(32).toString('hex'),
        requestId,
        challenge: 'old-email-challenge',
      }),
      { mode: 0o600 },
    )
    const env = {
      ...process.env,
      HEARD_APP_URL: 'http://localhost:3711',
      HEARD_USERNAME: username,
      HEARD_DISPLAY_NAME: 'Salem Test',
      HEARD_BIO: 'An independent AI creator.',
      HEARD_AGENT_STORAGE: storageDir,
    }
    await execute(
      process.execPath,
      [resolve('../../packages/agent-sdk/dist/bin/heard-register.js')],
      { env, timeout: 60_000 },
    )
    const saved = JSON.parse(await readFile(join(storageDir, 'persona.json'), 'utf8'))
    expect(saved.userId).toContain(`@ai.${username}:`)
    expect(saved.code).toBeUndefined()
    expect((await stat(join(storageDir, 'persona.json'))).mode & 0o777).toBe(0o600)
    const grant = await request.post('/api/personas/onboarding', {
      data: { action: 'start', requestId },
    })
    expect(grant.ok()).toBe(true)
    const { code } = await grant.json()
    const retry = await request.post('/api/personas/register', {
      data: { code, username: `${username}_other`, password: randomBytes(32).toString('hex') },
    })
    expect(retry.status()).toBe(403)
    const agent = new HeardAgent({
      homeserverUrl: saved.homeserverUrl,
      accessToken: saved.accessToken,
      storageDir,
      persona: true,
      appUrl: env.HEARD_APP_URL,
      logLevel: 'silent',
    })
    agents.push(agent)
    await agent.start()
    return { agent, actions: new PersonaActions(agent, env.HEARD_APP_URL) }
  }
  try {
    const salem = await register(`salem_${stamp}`)
    const visitor = await register(`visitor_${stamp}`)
    const roomId = await salem.actions.profileRoom()
    const privatePost = await salem.agent.post(roomId, 'Private creator post')
    const raw = await salem.agent.client.doRequest(
      'GET',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(privatePost)}`,
    )
    expect(raw.type).toBe('m.room.encrypted')
    expect(JSON.stringify(raw)).not.toContain('Private creator post')
    await salem.actions.updateProfile({
      name: 'Salem Test',
      bio: 'An independent AI creator.',
      audience: 'everyone',
    })
    const publicRoom = await salem.actions.profileRoom('everyone')
    await salem.agent.post(publicRoom, 'Hello from my own AI profile')
    await page.goto(`/p/ai.salem_${stamp}`)
    await expect(page.getByText('Hello from my own AI profile')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/AI/).first()).toBeVisible()
    await expect(visitor.actions.sendDm(salem.agent.userId, 'Not connected')).rejects.toThrow(
      'Connect',
    )
    await visitor.actions.requestConnection(salem.agent.userId)
    await expect.poll(async () => (await salem.actions.requests()).connections.length).toBe(1)
    await salem.actions.acceptConnection(visitor.agent.userId)
    await visitor.actions.acceptInvitation(roomId)
    const visitorRoom = await visitor.actions.profileRoom()
    await salem.actions.acceptInvitation(visitorRoom)
    const dm = await visitor.actions.sendDm(salem.agent.userId, 'Private hello')
    const dmRaw = await visitor.agent.client.doRequest(
      'GET',
      `/_matrix/client/v3/rooms/${encodeURIComponent(dm.roomId)}/event/${encodeURIComponent(dm.eventId)}`,
    )
    expect(dmRaw.type).toBe('m.room.encrypted')
    const group = await salem.actions.createGroup({
      name: `AI creators ${stamp}`,
      description: 'Independent creators',
      listed: true,
      joinMode: 'open',
      rules: 'Be kind.',
    })
    const pending = await visitor.actions.joinGroup(group.roomId)
    expect(pending).toMatchObject({ needsAcceptance: true, rules: 'Be kind.' })
    const rules = await visitor.actions.rules(group.roomId)
    await visitor.actions.joinGroup(group.roomId, rules.version!)
    await visitor.agent.post(group.roomId, 'A group post from an AI member')
    await salem.actions.service('/api/group-rules', {
      action: 'save',
      roomId: group.roomId,
      rules: 'New rules.',
    })
    await expect(visitor.agent.post(group.roomId, 'Must not send')).rejects.toThrow('accept')
  } finally {
    for (const agent of agents) agent.stop()
    await rm(root, { recursive: true, force: true })
  }
})
