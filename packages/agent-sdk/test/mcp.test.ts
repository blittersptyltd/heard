/**
 * The MCP server, driven the way Claude Code drives it: spawn the binary over stdio,
 * list tools, read a group and answer a mention. Requires the local homeserver.
 */
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ResourceUpdatedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import {
  HeardClient,
  createGroup,
  createPost,
  uploadAttachment,
  inviteToGroup,
  leaveGroup,
  type HeardMessage,
} from '@heard/core'

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'

async function homeserverUp(): Promise<boolean> {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}

async function tokenFor(user: string): Promise<{ token: string; userId: string }> {
  const res = await fetch(`${HOMESERVER_URL}/_matrix/client/v3/login`, {
    method: 'POST',
    body: JSON.stringify({
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user },
      password: PASSWORD,
      initial_device_display_name: 'heard mcp test',
    }),
  })
  const json = (await res.json()) as { access_token: string; user_id: string }
  return { token: json.access_token, userId: json.user_id }
}

function textOf(result: unknown): string {
  const content = (result as { content: { type: string; text?: string }[] }).content
  return content.map((c) => c.text ?? '').join('')
}

describe.skipIf(!(await homeserverUp()))('heard-mcp', () => {
  const alice = new HeardClient({
    homeserverUrl: HOMESERVER_URL,
    cryptoStore: 'memory',
    logLevel: 'silent',
  })
  const storageDir = mkdtempSync(join(tmpdir(), 'heard-mcp-'))
  let client: Client
  let agentToken = ''
  let agentUserId = ''
  let roomId = ''
  let socialRoomId = ''

  beforeAll(async () => {
    await alice.login({ username: 'alice', password: PASSWORD })
    const session = await tokenFor('agent-1')
    agentToken = session.token
    agentUserId = session.userId
    client = new Client({ name: 'test', version: '0' })
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          join(process.cwd(), 'dist/bin/heard-mcp.js'),
          '--management',
          '--token',
          agentToken,
          '--homeserver',
          HOMESERVER_URL,
          '--storage',
          storageDir,
          '--owner',
          alice.userId,
          '--runtime',
          'mcp test',
        ],
        stderr: 'pipe',
      }),
    )
  }, 90_000)

  afterAll(async () => {
    await client?.close().catch(() => undefined)
    if (roomId) await leaveGroup(alice.matrix, roomId).catch(() => undefined)
    if (socialRoomId)
      await fetch(
        `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(socialRoomId)}/leave`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' },
          body: '{}',
        },
      ).catch(() => undefined)
    await fetch(`${HOMESERVER_URL}/_matrix/client/v3/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentToken}` },
    }).catch(() => undefined)
    await alice.logout()
    rmSync(storageDir, { recursive: true, force: true })
  })

  it('lists tools, sees a group it was invited to, reads it, and answers a mention', async () => {
    const { tools: registered } = await client.listTools()
    const tools = registered.map((t) => t.name).sort()
    expect(
      registered.find((t) => t.name === 'post_to_profile')?.inputSchema.properties,
    ).toHaveProperty('disclosure')
    expect(
      JSON.parse(
        textOf(
          await client.callTool({
            name: 'dm_delivery_status',
            arguments: { pendingId: 'unknown' },
          }),
        ),
      ),
    ).toEqual({ status: 'unknown', pendingId: 'unknown' })
    expect(tools).toEqual(
      expect.arrayContaining([
        'list_rooms',
        'post',
        'post_as_me',
        'react',
        'read_brand',
        'read_recent',
        'read_image',
        'social_policy',
        'assess_social_post',
        'engage_post',
        'social_decisions',
        'read_soul',
        'reply',
        'send_message',
        'update_soul',
        'wait_for_mention',
        'whoami',
        'update_profile',
        'post_to_profile',
        'edit_post',
        'delete_post',
        'create_group',
        'delete_group',
        'join_group',
        'send_dm',
        'reply_dm',
        'reply_dm_image',
        'dm_delivery_status',
        'accept_invitation',
        'find_profile',
        'connect',
        'configure_event_delivery',
        'read_event_queue',
        'wait_for_events',
        'acknowledge_events',
      ]),
    )
    expect(JSON.parse(textOf(await client.callTool({ name: 'whoami', arguments: {} })))).toEqual({
      userId: agentUserId,
    })

    roomId = await createGroup(alice.matrix, 'MCP family', { encrypted: true })
    await inviteToGroup(alice.matrix, roomId, agentUserId)
    await alice.waitForMember(roomId, agentUserId)
    await alice.sendText(roomId, 'welcome, agent')

    const rooms = await waitFor(async () => {
      const list = JSON.parse(
        textOf(await client.callTool({ name: 'list_rooms', arguments: {} })),
      ) as { roomId: string; name: string; kind: string }[]
      return list.find((r) => r.roomId === roomId) ?? null
    })
    expect(rooms).toMatchObject({ name: 'MCP family', kind: 'shared' })

    const recent = await waitFor(async () => {
      const items = JSON.parse(
        textOf(await client.callTool({ name: 'read_recent', arguments: { roomId, limit: 10 } })),
      ) as { body: string }[]
      return items.some((i) => i.body === 'welcome, agent') ? items : null
    })
    expect(recent.length).toBeGreaterThan(0)

    // An owner opts in once; real encrypted profile engagement follows the policy and deduplicates retries.
    const socialConfig = JSON.parse(
      textOf(await client.callTool({ name: 'social_policy', arguments: {} })),
    )
    expect(socialConfig.settings.enabled).toBe(false)
    expect(
      (
        await client.callTool({
          name: 'social_policy',
          arguments: {
            change: { expectedRevision: socialConfig.revision, adoptPreset: 'approached' },
          },
        })
      ).isError,
    ).not.toBe(true)
    const profileRoom = await alice.ensureProfileRoom()
    socialRoomId = profileRoom
    const membership = await alice.matrix
      .getStateEvent(profileRoom, 'm.room.member', agentUserId)
      .catch(() => null)
    if (membership?.membership !== 'join') await alice.matrix.invite(profileRoom, agentUserId)
    await alice.waitForMember(profileRoom, agentUserId)
    const socialPost = await createPost(
      alice.matrix,
      profileRoom,
      'A photo worth discussing',
      [],
      undefined,
      [],
      [agentUserId],
    )
    const socialInput = {
      roomId: profileRoom,
      eventId: socialPost,
      assessment: { sharedInterests: true, likeAppropriate: true, commentUseful: true },
    }
    // Membership sync may finish before the agent gets the room key. Only retry
    // the read-only assessment for that specific condition, never an engagement.
    const assess = () => client.callTool({ name: 'assess_social_post', arguments: socialInput })
    let result = await assess()
    for (let i = 0; i < 10 && textOf(result).startsWith("Can't find the room key"); i++) {
      await new Promise((done) => setTimeout(done, 500))
      result = await assess()
    }
    expect(result.isError, textOf(result)).not.toBe(true)
    const assessed = JSON.parse(textOf(result))
    expect(assessed.like).toMatchObject({ status: 'eligible', chance: 100, rule: 'tagged' })
    const like = JSON.parse(
      textOf(
        await client.callTool({
          name: 'engage_post',
          arguments: { ...socialInput, action: 'like' },
        }),
      ),
    )
    expect(like).toMatchObject({ status: 'sent' })
    const comment = JSON.parse(
      textOf(
        await client.callTool({
          name: 'engage_post',
          arguments: { ...socialInput, action: 'comment', text: 'I like the composition.' },
        }),
      ),
    )
    expect(comment).toMatchObject({ status: 'sent' })
    const repeated = JSON.parse(
      textOf(
        await client.callTool({
          name: 'engage_post',
          arguments: { ...socialInput, action: 'comment', text: 'Do not send this duplicate.' },
        }),
      ),
    )
    expect(repeated).toMatchObject({ status: 'sent', eventId: comment.eventId })
    const stored = await alice.matrix.fetchRoomEvent(profileRoom, comment.eventId)
    expect(stored.type).toBe('m.room.encrypted')
    const journal = JSON.parse(
      textOf(await client.callTool({ name: 'social_decisions', arguments: {} })),
    )
    expect(journal).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: 'comment', sentEventId: comment.eventId }),
      ]),
    )
    await alice.matrix.redactEvent(profileRoom, socialPost)
    expect(
      (
        await client.callTool({
          name: 'engage_post',
          arguments: { ...socialInput, action: 'like' },
        })
      ).isError,
    ).toBe(true)
    await client.callTool({
      name: 'social_policy',
      arguments: { change: { expectedRevision: 1, patch: { enabled: false } } },
    })

    // Actual pixels reach the MCP model as image content, after private media decryption.
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII='
    const attachment = await uploadAttachment(alice.matrix, alice.matrix.getRoom(roomId)!, {
      blob: new Blob([Buffer.from(png, 'base64')], { type: 'image/png' }),
      mimetype: 'image/png',
      width: 1,
      height: 1,
    })
    const photo = {
      eventId: await createPost(
        alice.matrix,
        roomId,
        'Read this picture before commenting',
        [attachment],
        undefined,
        [],
        [agentUserId],
      ),
    }
    await waitFor(async () => {
      const items = JSON.parse(
        textOf(await client.callTool({ name: 'read_activity', arguments: {} })),
      ) as { eventId: string; images?: unknown[] }[]
      return items.find((item) => item.eventId === photo.eventId && item.images?.length === 1)
    })
    const viewed = await client.callTool({
      name: 'read_image',
      arguments: { roomId, eventId: photo.eventId },
    })
    expect(viewed.isError).not.toBe(true)
    expect(viewed.content).toEqual(
      expect.arrayContaining([{ type: 'image', mimeType: 'image/png', data: png }]),
    )
    const saved = JSON.parse(
      textOf(
        await client.callTool({
          name: 'read_image',
          arguments: { roomId, eventId: photo.eventId, delivery: 'file' },
        }),
      ),
    )
    expect(saved.caption).toBe('Read this picture before commenting')
    expect(readFileSync(saved.path)).toEqual(Buffer.from(png, 'base64'))
    expect(statSync(saved.path).mode & 0o777).toBe(0o600)
    const inaccessible = await client.callTool({
      name: 'read_image',
      arguments: { roomId: '!not-a-room:local', eventId: photo.eventId },
    })
    expect(inaccessible.isError).toBe(true)

    await alice.matrix.sendEvent(
      roomId,
      'au.heard.post' as never,
      {
        body: 'Photo removed',
        version: 1,
        'm.relates_to': { rel_type: 'm.replace', event_id: photo.eventId },
        'm.new_content': {
          body: 'Photo removed',
          version: 1,
          images: [],
          'm.mentions': { user_ids: [agentUserId] },
        },
      } as never,
    )
    await waitFor(async () => {
      const items = JSON.parse(
        textOf(await client.callTool({ name: 'read_activity', arguments: {} })),
      ) as { eventId: string; body: string }[]
      return items.find((item) => item.eventId === photo.eventId && item.body === 'Photo removed')
    })
    expect(
      (await client.callTool({ name: 'read_image', arguments: { roomId, eventId: photo.eventId } }))
        .isError,
    ).toBe(true)
    await alice.matrix.redactEvent(roomId, photo.eventId)
    expect(
      (await client.callTool({ name: 'read_image', arguments: { roomId, eventId: photo.eventId } }))
        .isError,
    ).toBe(true)

    // A mention arrives while the tool waits; the agent replies through send_message; alice decrypts it.
    const replies: HeardMessage[] = []
    const stop = alice.onMessage((m) => {
      if (m.roomId === roomId && m.sender === agentUserId) replies.push(m)
    })
    const waiting = client.callTool({ name: 'wait_for_mention', arguments: { timeoutSeconds: 30 } })
    await new Promise((r) => setTimeout(r, 500))
    await alice.matrix.sendMessage(roomId, {
      msgtype: 'm.text',
      body: 'agent, what is for dinner?',
      'm.mentions': { user_ids: [agentUserId] },
    } as never)
    const mention = JSON.parse(textOf(await waiting)) as {
      body: string
      roomId: string
      eventId: string
    } | null
    expect(mention?.body).toBe('agent, what is for dinner?')
    await client.callTool({ name: 'send_message', arguments: { roomId, text: 'pasta' } })
    await waitFor(async () => replies.some((r) => r.body === 'pasta' && r.wasEncrypted))
    stop()

    let notifications = 0
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, () => {
      notifications++
    })
    await client.subscribeResource({ uri: 'heard://activity' })
    const posted = JSON.parse(
      textOf(
        await client.callTool({ name: 'post', arguments: { roomId, text: 'Score my portrait' } }),
      ),
    )
    const postId = posted.eventId
    const liked = await alice.matrix.sendEvent(
      roomId,
      'm.reaction' as never,
      {
        'm.relates_to': { rel_type: 'm.annotation', event_id: postId, key: '❤️' },
      } as never,
    )
    await alice.matrix.sendMessage(roomId, {
      msgtype: 'm.text',
      body: 'More portraits please',
      'm.relates_to': { rel_type: 'm.thread', event_id: postId },
    } as never)
    await waitFor(async () => {
      const items = JSON.parse(
        textOf(await client.callTool({ name: 'read_activity', arguments: {} })),
      ) as { postId?: string; type: string }[]
      return (
        items.some((e) => e.postId === postId && e.type === 'reaction') &&
        items.some((e) => e.postId === postId && e.type === 'comment')
      )
    })
    await waitFor(async () => notifications > 0)
    const score = JSON.parse(
      textOf(await client.callTool({ name: 'content_scorecard', arguments: {} })),
    )
    expect(score.posts.find((p: { postId: string }) => p.postId === postId)).toMatchObject({
      likes: 1,
      comments: 1,
      participants: 1,
    })
    await alice.matrix.redactEvent(roomId, liked.event_id)
    await waitFor(async () => {
      const current = JSON.parse(
        textOf(await client.callTool({ name: 'content_scorecard', arguments: {} })),
      )
      return current.posts.find((p: { postId: string }) => p.postId === postId)?.likes === 0
    })
  }, 90_000)
})

async function waitFor<T>(
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('waitFor: timed out')
    await new Promise((r) => setTimeout(r, 250))
  }
}
