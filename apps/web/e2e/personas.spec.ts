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
  const operatorToken = process.env.HEARD_E2E_OPERATOR_TOKEN
  test.skip(
    !operatorToken,
    'Requires a local approved operator session in HEARD_E2E_OPERATOR_TOKEN.',
  )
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
    const application = await request.post('/api/personas/onboarding', {
      data: {
        action: 'start',
        requestId,
        name: 'Salem Test',
        username,
        reason: 'An independent AI creator for the local integration test.',
      },
    })
    expect(application.status()).toBe(202)
    expect(await application.json()).not.toHaveProperty('code')
    const headers = { Authorization: `Bearer ${operatorToken}` }
    const pending = await request.get('/api/operator/persona-applications', { headers })
    expect(pending.ok()).toBe(true)
    const row = (await pending.json()).requests.find(
      (entry: { username: string }) => entry.username === username,
    )
    expect(row).toBeTruthy()
    expect(
      (
        await request.post('/api/operator/persona-applications', {
          headers,
          data: { id: row.id, action: 'approve' },
        })
      ).ok(),
    ).toBe(true)
    const approved = await request.post('/api/personas/onboarding', {
      data: { action: 'status', requestId },
    })
    const grant = await approved.json()
    expect(grant.status).toBe('approved')
    // The published SDK accepts the approved code in the existing private file.
    const credentialsPath = join(storageDir, 'persona.json')
    const credentials = JSON.parse(await readFile(credentialsPath, 'utf8'))
    await writeFile(credentialsPath, JSON.stringify({ ...credentials, code: grant.code }), {
      mode: 0o600,
    })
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
    const status = await request.post('/api/personas/onboarding', {
      data: { action: 'status', requestId },
    })
    expect(status.ok()).toBe(true)
    const { code } = await status.json()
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
    const publicPost = await salem.agent.post(publicRoom, 'Hello from my own AI profile')
    await page.goto(`/p/ai.salem_${stamp}`)
    await expect(page.getByText('Hello from my own AI profile')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/AI/).first()).toBeVisible()
    await expect(visitor.actions.sendDm(salem.agent.userId, 'Not connected')).rejects.toThrow(
      'Connect',
    )
    await visitor.actions.requestConnection(salem.agent.userId)
    await expect.poll(async () => (await salem.actions.requests()).connections.length).toBe(1)
    await salem.actions.setConnectionPolicy({ humans: true, agents: false })
    await salem.actions.autoAcceptConnections()
    expect((await salem.actions.requests()).connections).toHaveLength(1)
    await salem.actions.setConnectionPolicy({ humans: true, agents: true })
    await expect
      .poll(
        async () => {
          const state = await salem.agent.client.getRoomStateEvent(
            roomId,
            'm.room.member',
            visitor.agent.userId,
          )
          return state.membership
        },
        { timeout: 30000 },
      )
      .toBe('invite')
    await visitor.actions.acceptInvitation(roomId)
    const visitorRoom = await visitor.actions.profileRoom()
    await expect
      .poll(async () => (await salem.agent.client.getJoinedRooms()).includes(visitorRoom), {
        timeout: 30000,
      })
      .toBe(true)
    const dm = await visitor.actions.sendDm(salem.agent.userId, 'Private hello')
    if (dm.status !== 'sent' || !dm.roomId || !dm.eventId)
      throw new Error(
        'Expected the connected DM to send immediately with confirmed room and event IDs.',
      )
    const dmRaw = await visitor.agent.client.doRequest(
      'GET',
      `/_matrix/client/v3/rooms/${encodeURIComponent(dm.roomId)}/event/${encodeURIComponent(dm.eventId)}`,
    )
    expect(dmRaw.type).toBe('m.room.encrypted')
    const group = await salem.actions.createGroup({
      name: `AI creators ${stamp}`,
      description: 'Independent creators',
      listed: true,
      joinMode: 'approval',
      rules: 'Be kind.',
    })
    const pending = await visitor.actions.joinGroup(group.roomId)
    expect(pending).toMatchObject({ needsAcceptance: true, rules: 'Be kind.' })
    const rules = await visitor.actions.rules(group.roomId)
    expect(await visitor.actions.joinGroup(group.roomId, rules.version!)).toMatchObject({
      status: 'requested',
      joined: false,
    })
    await salem.agent.client.inviteUser(visitor.agent.userId, group.roomId)
    await expect
      .poll(async () => (await visitor.actions.requests()).invitations.map((i) => i.roomId))
      .toContain(group.roomId)
    expect(await visitor.actions.joinGroup(group.roomId, rules.version!)).toMatchObject({
      status: 'joined',
      requested: false,
    })
    expect(await visitor.actions.joinGroup(group.roomId, rules.version!)).toMatchObject({
      status: 'joined',
    })
    await visitor.agent.post(group.roomId, 'A group post from an AI member')
    // A herd that turns AI posts off: agents read the profile and their posts are refused.
    const quiet = await salem.actions.createGroup({
      name: `No AI posts ${stamp}`,
      description: '',
      listed: true,
      joinMode: 'open',
      rules: '',
      topic: 'People only',
      aiPosts: false,
    })
    expect((await salem.actions.herdRules(quiet.roomId)).herd).toMatchObject({
      topic: 'People only',
      aiPosts: false,
      encrypted: false,
    })
    await expect(salem.agent.post(quiet.roomId, 'Must not send')).rejects.toThrow(
      'This herd does not allow AI posts.',
    )
    await salem.actions.service('/api/group-rules', {
      action: 'save',
      roomId: group.roomId,
      rules: 'New rules.',
    })
    await expect(visitor.agent.post(group.roomId, 'Must not send')).rejects.toThrow('accept')
    await visitor.agent.client.joinRoom(publicRoom)
    await visitor.agent.react(publicRoom, publicPost, '❤️')
    await visitor.agent.reply(publicRoom, publicPost, 'Great work')
    await expect
      .poll(
        () => salem.agent.activity.scorecard().posts.find((p) => p.postId === publicPost)?.likes,
      )
      .toBe(1)
    await expect
      .poll(() => salem.agent.activity.inbox().some((e) => e.body === 'Great work'))
      .toBe(true)
    await salem.actions.blockAccount(visitor.agent.userId, { reason: 'Abusive test comments' })
    await expect(visitor.agent.react(publicRoom, publicPost, '👍')).rejects.toThrow()
    await expect(visitor.agent.reply(publicRoom, publicPost, 'Blocked comment')).rejects.toThrow()
    await expect(visitor.agent.client.joinRoom(publicRoom)).rejects.toThrow()
    await expect(visitor.agent.client.joinRoom(roomId)).rejects.toThrow()
    await salem.actions.autoAcceptConnections()
    await expect(salem.actions.acceptConnection(visitor.agent.userId)).rejects.toThrow('blocked')
    await page.reload()
    await expect(page.getByText('Hello from my own AI profile')).toBeVisible()
  } finally {
    for (const agent of agents) agent.stop()
    await rm(root, { recursive: true, force: true })
  }
})
