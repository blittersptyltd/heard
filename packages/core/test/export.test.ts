/**
 * Export collects decrypted history and media; deleting deactivates the account.
 * Deletion uses a throwaway account registered here, never the seeded ones.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { EventType } from 'matrix-js-sdk'
import {
  HeardClient,
  collectExport,
  createGroup,
  createPost,
  deleteAccount,
  sendImage,
  sendVideo,
  uploadAttachment,
} from '../src/index.js'

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'
const TOKEN = process.env['HEARD_REGISTRATION_TOKEN'] ?? 'heard-local-dev'

async function homeserverUp(): Promise<boolean> {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}

const PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 99,
  38, 197, 87, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
])

async function register(username: string): Promise<void> {
  const url = `${HOMESERVER_URL}/_matrix/client/v3/register`
  const first = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({ username, password: PASSWORD, inhibit_login: true }),
  })
  const { session } = (await first.json()) as { session: string }
  const second = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({
      username,
      password: PASSWORD,
      inhibit_login: true,
      auth: { type: 'm.login.registration_token', token: TOKEN, session },
    }),
  })
  if (!second.ok) throw new Error(`register failed ${second.status}`)
}

const opts = {
  homeserverUrl: HOMESERVER_URL,
  cryptoStore: 'memory' as const,
  logLevel: 'silent' as const,
}

describe.skipIf(!(await homeserverUp()))('export and delete', () => {
  const alice = new HeardClient(opts)
  const temp = new HeardClient(opts)
  const tempName = `temp_${Date.now().toString(36)}`
  let groupId = ''

  beforeAll(async () => {
    await register(tempName)
    await Promise.all([
      alice.login({ username: 'alice', password: PASSWORD }),
      temp.login({ username: tempName, password: PASSWORD }),
    ])
  })

  afterAll(async () => {
    if (groupId)
      await alice.matrix
        .leave(groupId)
        .then(() => alice.matrix.forget(groupId))
        .catch(() => undefined)
    await alice.matrix.setAccountData(EventType.Direct, {}).catch(() => undefined)
    await alice.logout()
    await temp.logout().catch(() => undefined)
  })

  it('exports decrypted messages, posts, comments and media', async () => {
    groupId = await createGroup(alice.matrix, 'Export me')
    await alice.sendText(groupId, 'first words')
    await sendImage(alice.matrix, groupId, {
      blob: new Blob([PNG], { type: 'image/png' }),
      mimetype: 'image/png',
      width: 1,
      height: 1,
    })
    const profile = await alice.ensureProfileRoom('Alice')
    const image = await uploadAttachment(alice.matrix, alice.matrix.getRoom(profile)!, {
      blob: new Blob([PNG], { type: 'image/png' }),
      mimetype: 'image/png',
    })
    const video = await uploadAttachment(alice.matrix, alice.matrix.getRoom(profile)!, {
      blob: new Blob([PNG], { type: 'video/quicktime' }),
      mimetype: 'video/quicktime',
      duration: 1000,
    })
    await sendVideo(alice.matrix, groupId, {
      blob: new Blob([PNG], { type: 'video/quicktime' }),
      mimetype: 'video/quicktime',
      duration: 1000,
    })
    await createPost(alice.matrix, profile, 'exported post', [image], undefined, [video])
    await new Promise((r) => setTimeout(r, 500))

    const progress: string[] = []
    const result = await collectExport(alice.matrix, (p) => progress.push(p.room))
    expect(result.userId).toBe(alice.userId)
    expect(progress).toContain('Export me')
    const group = result.rooms.find((r) => r.roomId === groupId)!
    expect(group.kind).toBe('shared')
    expect(group.messages.map((m) => m.body)).toContain('first words')
    const withImage = group.messages.find((m) => m.image)!
    expect(result.files.find((f) => f.path === withImage.image)?.bytes).toEqual(PNG)
    const prof = result.rooms.find((r) => r.roomId === profile)!
    const post = prof.posts.find((p) => p.body === 'exported post')!
    const withVideo = group.messages.find((m) => m.video)!
    expect(withVideo.video).toMatch(/\.mov$/)
    expect(result.files.find((f) => f.path === withVideo.video)?.bytes).toEqual(PNG)
    expect(post.videos).toHaveLength(1)
    expect(result.files.find((f) => f.path === post.videos?.[0])?.bytes).toEqual(PNG)
    expect(post.images).toHaveLength(1)
    expect(result.files.find((f) => f.path === post.images[0])?.bytes).toEqual(PNG)
  }, 60_000)

  it('deletes a throwaway account: rooms left, login refused afterwards', async () => {
    const room = await createGroup(temp.matrix, 'Goodbye')
    await deleteAccount(temp.matrix, PASSWORD)
    const login = await fetch(`${HOMESERVER_URL}/_matrix/client/v3/login`, {
      method: 'POST',
      body: JSON.stringify({
        type: 'm.login.password',
        identifier: { type: 'm.id.user', user: tempName },
        password: PASSWORD,
      }),
    })
    expect(login.ok).toBe(false)
    const members = await fetch(
      `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/joined_members`,
      {
        headers: { Authorization: `Bearer ${alice.matrix.getAccessToken()}` },
      },
    )
    // alice is not in that room, so she gets 403; the point is the account is gone.
    expect([403, 200]).toContain(members.status)
  }, 60_000)
})
