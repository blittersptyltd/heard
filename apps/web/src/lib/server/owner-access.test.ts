import sharp from 'sharp'
import { assistantHerdImage, herdImageChange, type ArtworkDeps } from './assistant-herd-image'
import { describe, expect, it } from 'vitest'
import { assistantAccess, updateOwnerProfile } from './owner-access'
import { publishAsOwner, type PublishDeps } from './post-as-owner'
import type { AgentRow } from './agents'
const owner = '@brad:test',
  agent = '@agent.brad.assistant:test',
  herd = '!herd:test',
  profile = '!public:test'
function fixture(patch: Partial<AgentRow> = {}, statePatch: Record<string, unknown> = {}) {
  const row: AgentRow = {
    matrix_user_id: agent,
    owner_user_id: owner,
    display_name: 'Assistant',
    runtime_label: 'Test',
    password_ciphertext: 'secret',
    created_at: '',
    revoked_at: null,
    can_post_as_owner: false,
    owner_herd_ids: [herd],
    can_update_owner_profile: false,
    owner_publish_token_ciphertext: 'encrypted-owner-secret',
    owner_publish_device_id: 'P',
    owner_publish_dedicated: true,
    ...patch,
  }
  const calls: { path: string; method: string; body: unknown; auth: string }[] = []
  const state: Record<string, unknown> = {
    'au.heard.group': { kind: 'shared' },
    'm.room.create': {},
    'm.room.name': { name: 'Gardening' },
    'm.room.power_levels': { users_default: 0, events: { 'au.heard.post': 0 } },
    'au.heard.group.profile': {
      topic: '',
      contentTypes: ['text', 'photos', 'links'],
      aiPosts: true,
    },
    ...statePatch,
  }
  const deps: PublishDeps = {
    homeserverUrl: 'http://hs.test',
    get: async (id) => (id === agent ? row : null),
    decrypt: () => 'owner-secret',
    rulesAccepted: async () => true,
    fetch: async (url, init) => {
      const path = decodeURIComponent(new URL(String(url)).pathname),
        method = init?.method ?? 'GET',
        auth = new Headers(init?.headers).get('authorization') ?? ''
      calls.push({
        path,
        method,
        auth,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      })
      if (path.endsWith('/account/whoami'))
        return Response.json({
          user_id:
            auth === 'Bearer assistant-token'
              ? agent
              : auth === 'Bearer owner-secret'
                ? owner
                : '@stranger:test',
        })
      if (path.endsWith('/joined_rooms'))
        return Response.json({ joined_rooms: [herd, profile, '!dm:test'] })
      if (path === `/_matrix/client/v3/rooms/${herd}/state`)
        return Response.json([
          ...Object.entries(state).map(([type, content]) => ({
            type,
            state_key: '',
            content,
            sender: statePatch.creator ?? owner,
          })),
          {
            type: 'm.room.member',
            state_key: owner,
            content: { membership: statePatch.membership ?? 'join' },
          },
        ])
      if (path.endsWith('/account_data/au.heard.public_profile_room'))
        return Response.json({ room_id: profile })
      if (path.includes(`/rooms/${profile}/state/au.heard.group/`))
        return Response.json({ kind: 'profile', audience: 'everyone' })
      if (path.endsWith(`/rooms/${profile}/state/m.room.create/`))
        return Response.json({ creator: owner })
      if (path.includes(`/rooms/${profile}/state/m.room.power_levels/`))
        return Response.json({ users: { [owner]: 100 } })
      if (path.endsWith('/m.room.encryption/')) return Response.json({}, { status: 404 })
      if (path.includes('/send/')) return Response.json({ event_id: '$sent' })
      if (method === 'PUT') return Response.json({})
      return Response.json({}, { status: 404 })
    },
  }
  return { deps, row, calls }
}
const writes = (f: ReturnType<typeof fixture>) => f.calls.filter((c) => c.method !== 'GET')
describe('assistant owner access', () => {
  it('publishes only into selected communities as the owner with mandatory attribution', async () => {
    const f = fixture()
    const out = await publishAsOwner(f.deps, {
      agentToken: 'assistant-token',
      herdId: herd,
      text: 'Hello',
      viaAgent: false,
    })
    expect(out.status).toBe(200)
    expect(writes(f)[0]).toMatchObject({
      auth: 'Bearer owner-secret',
      body: { body: 'Hello', via: { agentUserId: agent } },
    })
    const before = writes(f).length
    expect(
      (
        await publishAsOwner(f.deps, {
          agentToken: 'assistant-token',
          herdId: '!other:test',
          text: 'Hello',
        })
      ).status,
    ).toBe(403)
    expect(
      (await publishAsOwner(f.deps, { agentToken: 'assistant-token', text: 'Profile not granted' }))
        .status,
    ).toBe(403)
    expect(writes(f)).toHaveLength(before)
  })
  it.each([
    [{ 'm.room.encryption': { algorithm: 'm.megolm.v1.aes-sha2' } }, 'encrypted_herd'],
    [{ 'm.room.create': { 'au.heard.chat': true } }, 'herd_unavailable'],
    [{ membership: 'leave' }, 'herd_unavailable'],
    [{ 'au.heard.group': { kind: 'shared', archived: true } }, 'herd_unavailable'],
    [{ 'au.heard.group': { kind: 'profile' } }, 'herd_unavailable'],
    [{ 'm.room.power_levels': { events: { 'au.heard.post': 50 } } }, 'cannot_post'],
    [
      { 'au.heard.group.profile': { topic: '', contentTypes: ['text'], aiPosts: false } },
      'herd_rules',
    ],
    [
      { 'au.heard.group.profile': { topic: '', contentTypes: ['photos'], aiPosts: true } },
      'herd_rules',
    ],
    [{ 'au.heard.group.profile': { broken: true } }, 'herd_rules'],
  ])('refuses a disallowed community before uploading or sending (%j)', async (state, reason) => {
    const f = fixture({}, state as Record<string, unknown>)
    expect(
      await publishAsOwner(f.deps, { agentToken: 'assistant-token', herdId: herd, text: 'Hello' }),
    ).toEqual({ status: 403, error: reason })
    expect(writes(f)).toEqual([])
  })
  it('rechecks rule acceptance and revocation on each request', async () => {
    const f = fixture()
    f.deps.rulesAccepted = async () => false
    expect(
      await publishAsOwner(f.deps, { agentToken: 'assistant-token', herdId: herd, text: 'Hello' }),
    ).toEqual({ status: 403, error: 'rules_not_accepted' })
    f.row.revoked_at = 'now'
    expect((await assistantAccess(f.deps, 'assistant-token')).status).toBe(403)
    expect(
      (await publishAsOwner(f.deps, { agentToken: 'assistant-token', herdId: herd, text: 'Hello' }))
        .status,
    ).toBe(403)
    expect(writes(f)).toEqual([])
  })
  it('allows any current or future joined community without granting profile access', async () => {
    const f = fixture({ can_post_in_any_herd: true, owner_herd_ids: [] })
    expect(
      (await publishAsOwner(f.deps, { agentToken: 'assistant-token', herdId: herd, text: 'Hello' }))
        .status,
    ).toBe(200)
    expect(await assistantAccess(f.deps, 'assistant-token')).toMatchObject({
      status: 200,
      result: {
        herdPosts: { scope: 'any', includesFutureHerds: true },
        herds: [{ roomId: herd, canPost: true }],
        profilePosts: { granted: false },
        profileUpdates: { granted: false },
      },
    })
    expect(
      (await publishAsOwner(f.deps, { agentToken: 'assistant-token', text: 'Profile' })).status,
    ).toBe(403)
    expect((await updateOwnerProfile(f.deps, 'assistant-token', { name: 'Changed' })).status).toBe(
      403,
    )
    f.row.can_post_in_any_herd = false
    expect(
      (
        await publishAsOwner(f.deps, {
          agentToken: 'assistant-token',
          herdId: herd,
          text: 'Revoked',
        })
      ).status,
    ).toBe(403)
    expect(writes(f)).toHaveLength(1)
  })
  it.each([
    [{ membership: 'leave' }, 'herd_unavailable'],
    [{ 'm.room.create': { 'au.heard.chat': true } }, 'herd_unavailable'],
    [{ 'm.room.encryption': { algorithm: 'm.megolm.v1.aes-sha2' } }, 'encrypted_herd'],
    [{ 'm.room.power_levels': { events: { 'au.heard.post': 50 } } }, 'cannot_post'],
    [
      { 'au.heard.group.profile': { topic: '', contentTypes: ['text'], aiPosts: false } },
      'herd_rules',
    ],
  ])('any-community permission still enforces restrictions (%j)', async (state, reason) => {
    const f = fixture(
      { can_post_in_any_herd: true, owner_herd_ids: [] },
      state as Record<string, unknown>,
    )
    expect(
      await publishAsOwner(f.deps, { agentToken: 'assistant-token', herdId: herd, text: 'Hello' }),
    ).toEqual({ status: 403, error: reason })
    expect(writes(f)).toEqual([])
  })
  it('reports exact grants and live community status without writes or owner credentials', async () => {
    const f = fixture({ can_update_owner_profile: true })
    const out = await assistantAccess(f.deps, 'assistant-token')
    expect(out).toMatchObject({
      status: 200,
      result: {
        profilePosts: { granted: false },
        profileUpdates: { granted: true },
        herds: [{ roomId: herd, name: 'Gardening', canPost: true }],
      },
    })
    expect(JSON.stringify(out)).not.toMatch(
      /owner-secret|encrypted-owner|password_ciphertext|accessToken/,
    )
    expect(writes(f)).toEqual([])
    expect((await assistantAccess(f.deps, 'other-account')).status).toBe(403)
  })
  it('does not let posting permissions edit the owner profile', async () => {
    const f = fixture({ can_post_as_owner: true })
    expect(await updateOwnerProfile(f.deps, 'assistant-token', { name: 'New' })).toEqual({
      status: 403,
      error: 'grant_off',
    })
    expect(writes(f)).toEqual([])
  })
  it('updates only requested owner details under the separate grant', async () => {
    const f = fixture({ can_update_owner_profile: true })
    const out = await updateOwnerProfile(f.deps, 'assistant-token', {
      name: 'New name',
      publicBio: 'Public bio',
    })
    expect(out).toMatchObject({ status: 200, result: { applied: ['name', 'publicBio'] } })
    expect(writes(f).every((c) => c.auth === 'Bearer owner-secret')).toBe(true)
    expect(writes(f).some((c) => c.path.includes(`/profile/${owner}/displayname`))).toBe(true)
    expect(writes(f).some((c) => c.path.includes('/send/au.heard.post/'))).toBe(false)
  })
  it('rejects privacy/security fields and empty updates without mutation', async () => {
    const f = fixture({ can_update_owner_profile: true })
    expect((await updateOwnerProfile(f.deps, 'assistant-token', {})).status).toBe(400)
    expect(
      (await updateOwnerProfile(f.deps, 'assistant-token', { name: 'New', public: true } as never))
        .status,
    ).toBe(400)
    expect(writes(f)).toEqual([])
  })
  it('reports partial profile failure and never claims complete success', async () => {
    const f = fixture({ can_update_owner_profile: true }),
      original = f.deps.fetch
    f.deps.fetch = async (url, init) =>
      String(url).includes('/state/m.room.name/')
        ? Response.json({}, { status: 500 })
        : original(url, init)
    expect(
      await updateOwnerProfile(f.deps, 'assistant-token', { name: 'New', publicBio: 'Later' }),
    ).toMatchObject({ status: 502, error: 'profile_update_incomplete', applied: ['name'] })
    expect(writes(f).some((c) => c.path.includes('profile_details'))).toBe(false)
  })
})

it('preserves the existing introduction when changing the public bio', async () => {
  const f = fixture({ can_update_owner_profile: true }),
    original = f.deps.fetch
  const intro = {
    url: 'mxc://test/intro',
    info: { mimetype: 'video/mp4', size: 100, duration: 5000, w: 200, h: 200 },
  }
  f.deps.fetch = async (url, init) => {
    const path = decodeURIComponent(new URL(String(url)).pathname)
    if (path.endsWith('/state/au.heard.profile_details_pointer/') && !init?.method)
      return Response.json({ event_id: '$previous' })
    if (path.endsWith('/event/$previous'))
      return Response.json({
        type: 'au.heard.profile_details',
        sender: owner,
        content: { version: 1, bio: 'Old', intro },
      })
    return original(url, init)
  }
  expect((await updateOwnerProfile(f.deps, 'assistant-token', { publicBio: 'New' })).status).toBe(
    200,
  )
  expect(
    writes(f).find((c) => c.path.includes('/send/au.heard.profile_details/'))?.body,
  ).toMatchObject({ bio: 'New', intro })
})

it('updates the owner photo under its separate grant and rejects invalid image data', async () => {
  const f = fixture({ can_update_owner_profile: true }),
    original = f.deps.fetch
  f.deps.fetch = async (url, init) =>
    String(url).includes('/upload')
      ? Response.json({ content_uri: 'mxc://test/avatar' })
      : original(url, init)
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF9sAAAAASUVORK5CYII='
  expect(
    (
      await updateOwnerProfile(f.deps, 'assistant-token', {
        avatar: { base64: png, mimetype: 'image/png' },
      })
    ).status,
  ).toBe(200)
  expect(writes(f).find((c) => c.path.endsWith('/avatar_url'))).toMatchObject({
    auth: 'Bearer owner-secret',
    body: { avatar_url: 'mxc://test/avatar' },
  })
  const before = writes(f).length
  expect(
    (
      await updateOwnerProfile(f.deps, 'assistant-token', {
        avatar: { base64: 'bm90IGFuIGltYWdl', mimetype: 'image/png' },
      })
    ).status,
  ).toBe(400)
  expect(writes(f)).toHaveLength(before)
})
it('never sends profile details into an encrypted room or uses expired owner credentials', async () => {
  const f = fixture({ can_update_owner_profile: true }),
    original = f.deps.fetch
  f.deps.fetch = async (url, init) =>
    String(url).endsWith('/m.room.encryption/')
      ? Response.json({ algorithm: 'm.megolm.v1.aes-sha2' })
      : original(url, init)
  expect(
    (await updateOwnerProfile(f.deps, 'assistant-token', { publicBio: 'Secret' })).status,
  ).toBe(403)
  f.deps.fetch = async (url, init) =>
    String(url).endsWith('/whoami') &&
    new Headers(init?.headers).get('authorization') === 'Bearer owner-secret'
      ? Response.json({}, { status: 401 })
      : original(url, init)
  expect(await updateOwnerProfile(f.deps, 'assistant-token', { name: 'No' })).toMatchObject({
    status: 403,
    error: 'publish_unavailable',
  })
  expect(writes(f)).toEqual([])
})

describe('assistant community images', () => {
  function artwork(patch: Partial<AgentRow> = {}, state: Record<string, unknown> = {}) {
    const f = fixture({ owner_herd_ids: [], herd_image_ids: [herd], ...patch }, state)
    let imageMxc: string | null = null
    let uploaded: Uint8Array | undefined
    const deps: ArtworkDeps = {
      ...f.deps,
      async fetch(url, init) {
        if (String(url).endsWith('/upload')) {
          expect(new Headers(init?.headers).get('authorization')).toBe('Bearer owner-secret')
          uploaded = init?.body as Uint8Array
          return Response.json({ content_uri: 'mxc://test/new' })
        }
        return f.deps.fetch(url, init)
      },
      async readImage(id, who) {
        expect([id, who]).toEqual([herd, owner])
        return { name: 'Garden', imageMxc }
      },
      async replaceImage(by, who, id, before, after) {
        expect([by, who, id, before]).toEqual([agent, owner, herd, imageMxc])
        imageMxc = after
        return true
      },
    }
    return { deps, uploaded: () => uploaded }
  }
  const read = { herdId: herd }
  const imageInput = async () => ({
    ...read,
    expectedImageMxc: null,
    image: {
      base64: (
        await sharp({ create: { width: 820, height: 640, channels: 3, background: 'green' } })
          .png()
          .toBuffer()
      ).toString('base64'),
    },
  })
  it('saves only the selected image, reads back the persisted reference and refuses stale edits', async () => {
    const f = artwork()
    const change = await imageInput()
    expect(herdImageChange.safeParse({ ...change, listed: true }).success).toBe(false)
    expect(await assistantAccess(f.deps, 'assistant-token')).toMatchObject({
      result: { herdImages: { roomIds: [herd] }, herds: [] },
    })
    expect(await assistantHerdImage(f.deps, 'assistant-token', change)).toMatchObject({
      status: 200,
      result: { verified: true, imageMxc: 'mxc://test/new' },
    })
    expect(await sharp(f.uploaded()).metadata()).toMatchObject({
      format: 'webp',
      width: 512,
      height: 512,
    })
    expect(await assistantHerdImage(f.deps, 'assistant-token', read)).toMatchObject({
      result: { name: 'Garden', imageMxc: 'mxc://test/new' },
    })
    expect(await assistantHerdImage(f.deps, 'assistant-token', change)).toMatchObject({
      status: 409,
    })
  })
  it('keeps explicitly granted Hermes artwork separate from all other permissions', async () => {
    const f = artwork()
    const persona = '@ai.summer:test'
    const revision = 'aabbccdd'
    const base = f.deps.fetch
    f.deps.fetch = async (url, init) =>
      String(url).endsWith('/whoami') &&
      new Headers(init?.headers).get('authorization') === 'Bearer persona'
        ? Response.json({ user_id: persona })
        : base(url, init)
    let allowed = false
    f.deps.hermesArtwork = async (id) => {
      expect(id).toBe(persona)
      return {
        matrix_user_id: persona,
        owner_user_id: owner,
        permissions: {},
        personaRevision: allowed ? revision : null,
        herd_image_ids: allowed ? [herd] : [],
        owner_publish_token_ciphertext: allowed ? 'private' : null,
        can_post_in_any_herd: false,
        can_post_as_owner: false,
        can_update_owner_profile: false,
        owner_herd_ids: [],
      }
    }
    expect(await assistantHerdImage(f.deps, 'persona', read)).toMatchObject({
      status: 403,
      error: 'grant_off',
    })
    allowed = true
    const access = await assistantAccess(f.deps, 'persona')
    expect(access).toMatchObject({
      result: {
        herdImages: { roomIds: [herd] },
        profileUpdates: { granted: false },
        profilePosts: { granted: false },
        herds: [{ roomId: herd, canPost: false, reason: 'grant_off' }],
      },
    })
    expect(JSON.stringify(access)).not.toContain('private')
    expect((await updateOwnerProfile(f.deps, 'persona', { name: 'test' })).status).toBe(403)
    expect((await publishAsOwner(f.deps, { agentToken: 'persona', text: 'test' })).status).toBe(403)
    expect((await assistantHerdImage(f.deps, 'persona', { herdId: '!other:test' })).status).toBe(
      403,
    )
    const original = await sharp({
      create: { width: 512, height: 512, channels: 3, background: 'orange' },
    })
      .png()
      .toBuffer()
    const replace = f.deps.replaceImage
    f.deps.replaceImage = async (by, who, id, before, after, rev) => {
      expect([by, rev]).toEqual([persona, revision])
      return replace(agent, who, id, before, after)
    }
    expect(
      await assistantHerdImage(f.deps, 'persona', {
        ...read,
        expectedImageMxc: null,
        image: { base64: original.toString('base64') },
      }),
    ).toMatchObject({ status: 200, result: { verified: true } })
    expect(
      (await sharp(f.uploaded()).raw().toBuffer()).equals(await sharp(original).raw().toBuffer()),
    ).toBe(true)
    allowed = false
    expect((await assistantHerdImage(f.deps, 'persona', read)).status).toBe(403)
  })
  it('does not promote broad posting or profile permissions to artwork access', async () => {
    const f = artwork({
      herd_image_ids: [],
      can_post_as_owner: true,
      owner_herd_ids: [herd],
      can_post_in_any_herd: true,
      can_update_owner_profile: true,
    })
    expect(await assistantHerdImage(f.deps, 'assistant-token', await imageInput())).toMatchObject({
      status: 403,
      error: 'grant_off',
    })
    expect(f.uploaded()).toBeUndefined()
  })
  it.each([
    [{ revoked_at: 'now' }, {}, 'revoked'],
    [{ herd_image_ids: ['!other:test'] }, {}, 'grant_off'],
    [{ owner_publish_token_ciphertext: null }, {}, 'publish_unavailable'],
    [{}, { creator: '@other:test' }, 'not_herd_creator'],
    [{}, { membership: 'leave' }, 'herd_unavailable'],
    [{}, { 'au.heard.group': { kind: 'shared', archived: true } }, 'herd_unavailable'],
    [{}, { 'm.room.encryption': {} }, 'encrypted_herd'],
  ] as [Partial<AgentRow>, Record<string, unknown>, string][])(
    'rejects unsupported permissions or rooms before upload (%j %j)',
    async (patch, state, error) => {
      const f = artwork(patch, state)
      expect(await assistantHerdImage(f.deps, 'assistant-token', await imageInput())).toMatchObject(
        { status: 403, error },
      )
      expect(f.uploaded()).toBeUndefined()
    },
  )
  it('rejects bad images and does not claim success on conflicts or mismatched readback', async () => {
    const f = artwork()
    const change = await imageInput()
    expect(
      await assistantHerdImage(f.deps, 'assistant-token', { ...change, image: { base64: 'abc' } }),
    ).toMatchObject({ status: 400 })
    expect(f.uploaded()).toBeUndefined()
    f.deps.replaceImage = async () => false
    expect(await assistantHerdImage(f.deps, 'assistant-token', change)).toMatchObject({
      status: 409,
    })
    f.deps.replaceImage = async () => true
    expect(await assistantHerdImage(f.deps, 'assistant-token', change)).toMatchObject({
      status: 502,
      error: 'herd_image_unverified',
    })
  })
})
