import { it, expect, vi } from 'vitest'
import { manageHerd, herdCommand, type ManagementDeps } from './herd-management'
import { publishAsOwner } from './post-as-owner'
import { assistantAccess } from './owner-access'
import type { HerdGrants } from '../herd-permissions'

const owner = '@owner:test',
  persona = '@ai.hm_00000000000000000000:test',
  herdId = '!herd:test',
  userId = '@member:test'
const commands = [
  { action: 'publish', text: 'Article test' },
  { action: 'edit', text: 'Updated', eventId: '$own' },
  { action: 'members', userId, operation: 'invite', reason: 'Requested' },
  { action: 'details', description: 'New' },
  { action: 'rules', rules: 'Be nice' },
  { action: 'moderate', eventId: '$other', reason: 'Spam' },
] as const
function setup(permissions: HerdGrants, encrypted = false, aiPosts = true) {
  const writes: string[] = []
  const grant = vi.fn(async () => ({
    personaRevision: 'current',
    matrix_user_id: persona,
    owner_user_id: owner,
    permissions,
    herd_image_ids: permissions.image ?? [],
    owner_herd_ids: permissions.publish ?? [],
    can_post_in_any_herd: false,
    can_post_as_owner: false,
    can_update_owner_profile: false,
    owner_publish_token_ciphertext: 'cipher',
  }))
  const deps: ManagementDeps = {
    get: async () => null,
    hermesArtwork: grant,
    homeserverUrl: 'https://test',
    decrypt: () => 'owner-token',
    rulesAccepted: async () => true,
    saveDetails: async () => !!writes.push('details'),
    saveRules: async () => !!writes.push('rules'),
    fetch: async (url, init) => {
      const path = decodeURIComponent(new URL(String(url)).pathname)
      const auth = new Headers(init?.headers).get('authorization')
      if (path.endsWith('/whoami'))
        return Response.json({ user_id: auth === 'Bearer owner-token' ? owner : persona })
      expect(auth).toBe('Bearer owner-token')
      if (path.endsWith('/state'))
        return Response.json([
          { type: 'm.room.create', state_key: '', sender: owner, content: {} },
          { type: 'au.heard.group', state_key: '', content: { kind: 'shared' } },
          { type: 'm.room.name', state_key: '', content: { name: 'Local AI' } },
          { type: 'm.room.member', state_key: owner, content: { membership: 'join' } },
          { type: 'm.room.power_levels', state_key: '', content: { users: { [owner]: 100 } } },
          {
            type: 'au.heard.group.profile',
            state_key: '',
            content: { topic: '', contentTypes: ['text', 'links'], aiPosts },
          },
          ...(encrypted ? [{ type: 'm.room.encryption' }] : []),
        ])
      if (path.includes('/relations/')) return Response.json({ chunk: [] })
      if (path.includes('/event/'))
        return Response.json({
          origin_server_ts: 1,
          event_id: path.split('/').at(-1),
          room_id: herdId,
          type: 'au.heard.post',
          sender: path.endsWith('$own') ? owner : userId,
          content: { body: 'Original', version: 1 },
        })
      writes.push(path)
      return Response.json({ event_id: '$new' })
    },
  }
  return { deps, writes, grant }
}
it.each(commands)('keeps $action scoped to one community and one permission', async (command) => {
  const { deps, writes } = setup({ [command.action]: [herdId] })
  for (const other of commands) {
    const result = await manageHerd(deps, 'direct', herdCommand.parse({ ...other, herdId }))
    expect(result.status).toBe(command === other ? 200 : 403)
  }
  expect(
    (await manageHerd(deps, 'direct', herdCommand.parse({ ...command, herdId: '!wrong:test' })))
      .status,
  ).toBe(403)
  expect(writes).toHaveLength(command.action === 'publish' ? 0 : 1)
})
it('allows only the selected room and blocks profile publishing and late revocation', async () => {
  const { deps, grant, writes } = setup({ publish: [herdId] })
  expect(await assistantAccess(deps, 'direct')).toMatchObject({
    result: { herds: [{ name: 'Local AI', canPost: true }] },
  })
  const draft = { agentToken: 'direct', text: 'Test' }
  expect((await publishAsOwner(deps, draft)).status).toBe(403)
  expect((await publishAsOwner(deps, { ...draft, herdId: '!wrong:test' })).status).toBe(403)
  expect(await publishAsOwner(deps, { ...draft, herdId })).toMatchObject({
    result: { author: owner, roomId: herdId, via: { agentUserId: persona } },
  })
  const current = await grant()
  grant
    .mockResolvedValueOnce(current)
    .mockResolvedValueOnce({ ...current, personaRevision: 'changed' })
  expect((await publishAsOwner(deps, { ...draft, herdId })).status).toBe(403)
  expect(writes).toHaveLength(1)
})
it('protects other authors, creator membership, encryption and AI restrictions', async () => {
  const { deps, writes } = setup({ edit: [herdId], moderate: [herdId], members: [herdId] })
  for (const input of [
    { ...commands[1], eventId: '$other' },
    { ...commands[5], eventId: '$own' },
    { ...commands[2], userId: owner },
  ])
    expect(
      (await manageHerd(deps, 'direct', herdCommand.parse({ ...input, herdId }))).status,
    ).toBeGreaterThanOrEqual(400)
  expect(writes).toHaveLength(0)
  for (const f of [
    setup({ publish: [herdId] }, true),
    setup({ publish: [herdId] }, false, false),
    setup({ image: [herdId] }),
  ]) {
    expect(
      (await publishAsOwner(f.deps, { agentToken: 'direct', text: 'Test', herdId })).status,
    ).toBe(403)
    expect(f.writes).toHaveLength(0)
  }
})

const receipt = { action: 'read', herdId, eventId: '$article' } as const
const article = {
  room_id: herdId,
  event_id: receipt.eventId,
  type: 'au.heard.post',
  sender: owner,
  origin_server_ts: 100,
  content: { body: 'Original', via: { agentUserId: persona }, version: 1 },
}
function readSetup(event: unknown = article, pages: unknown[] = [{ chunk: [] }]) {
  const fixture = setup({ publish: [herdId] })
  const { deps } = fixture
  const original = deps.fetch
  const reads: string[] = []
  deps.fetch = async (url, init) => {
    const path = decodeURIComponent(new URL(String(url)).pathname)
    if (!path.includes('/event/') && !path.includes('/relations/')) return original(url, init)
    expect(init?.method ?? 'GET').toBe('GET')
    expect(init?.cache).toBe('no-store')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer owner-token')
    reads.push(path)
    if (path.endsWith('/event/$article')) return Response.json(event)
    expect(path).toBe(
      '/_matrix/client/v1/rooms/!herd:test/relations/$article/m.replace/au.heard.post',
    )
    const page = pages.shift()
    return page ? Response.json(page) : new Response(null, { status: 503 })
  }
  return { ...fixture, reads }
}
it('reads the actual publish receipt, including Markdown and hard breaks, without writing again', async () => {
  const saved = { ...article }
  const { deps, reads, writes } = readSetup(saved)
  const text = '# Title — café\n\n**Bold**  \n[Read](https://example.org)\n\n```js\n  x()\n```'
  const base = deps.fetch
  deps.fetch = async (url, init) => {
    if (!String(url).includes('/send/')) return base(url, init)
    saved.content = JSON.parse(String(init?.body))
    return Response.json({ event_id: receipt.eventId })
  }
  const published = await publishAsOwner(deps, {
    herdId,
    agentToken: 'direct',
    text,
    sensitive: true,
    contentWarning: 'Warning',
  })
  if (published.status !== 200) throw Error('publish failed')
  const input = herdCommand.parse({
    action: 'read',
    herdId: published.result.roomId,
    eventId: published.result.eventId,
  })
  const result = await manageHerd(deps, 'direct', input)
  expect(result).toEqual({
    status: 200,
    result: {
      ...receipt,
      author: owner,
      publishedAt: 100,
      format: 'markdown',
      text,
      images: [],
      sensitive: true,
      contentWarning: 'Warning',
    },
  })
  expect(reads).toHaveLength(2)
  expect(writes).toHaveLength(0)
  expect(herdCommand.safeParse({ ...receipt, text: 'draft' }).success).toBe(false)
})
it('resolves paginated edits like the community feed and exposes only saved media metadata', async () => {
  const edit = {
    ...article,
    event_id: '$edit',
    origin_server_ts: 120,
    content: {
      'm.relates_to': { rel_type: 'm.replace', event_id: receipt.eventId },
      'm.new_content': {
        body: '## New\n\n- first\n- second',
        private: 'hidden',
        images: [
          {
            url: 'mxc://test/b',
            info: { w: 200, h: 300, mimetype: 'image/png' },
            secret: 'hidden',
          },
          { url: 'mxc://test/a', info: { mimetype: 'image/jpeg' } },
        ],
      },
    },
  }
  const { deps, reads } = readSetup(article, [
    {
      chunk: [
        {
          ...edit,
          sender: userId,
          origin_server_ts: 150,
          content: { ...edit.content, 'm.new_content': { body: 'foreign' } },
        },
      ],
      next_batch: 'next',
    },
    { chunk: [edit] },
  ])
  const out = await manageHerd(deps, 'direct', receipt)
  expect(out).toEqual({
    status: 200,
    result: {
      ...receipt,
      author: owner,
      publishedAt: 100,
      editedAt: 120,
      format: 'markdown',
      text: '## New\n\n- first\n- second',
      sensitive: false,
      images: [
        { url: 'mxc://test/b', w: 200, h: 300, mimetype: 'image/png' },
        { url: 'mxc://test/a', mimetype: 'image/jpeg' },
      ],
    },
  })
  expect(reads).toHaveLength(3)
})
it('does not reveal unrelated, redacted or mismatched events', async () => {
  for (const patch of [
    { sender: userId },
    { event_id: '$other' },
    { room_id: '!other:test' },
    { state_key: '' },
    { type: 'm.room.message' },
    { unsigned: { redacted_because: {} } },
    { content: { body: 'Owner only' } },
    { content: { ...article.content, via: { agentUserId: '@different:test' } } },
    {
      content: {
        ...article.content,
        'm.relates_to': { rel_type: 'm.replace', event_id: '$other' },
      },
    },
  ]) {
    const { deps, reads } = readSetup({ ...article, ...patch })
    expect(await manageHerd(deps, 'direct', receipt)).toEqual({
      status: 404,
      error: 'post_unavailable',
    })
    expect(reads).toHaveLength(1)
  }
})
it('rejects unavailable edits, revoked grants, unrelated permissions and encrypted communities', async () => {
  for (const pages of [[], [{ chunk: [], next_batch: 'more' }], [{ chunk: [article] }]]) {
    expect(await manageHerd(readSetup(article, pages).deps, 'direct', receipt)).toEqual({
      status: 502,
      error: 'post_unverified',
    })
  }
  const { deps, grant } = readSetup()
  const row = await grant()
  grant.mockResolvedValueOnce(row).mockResolvedValueOnce({ ...row, personaRevision: 'changed' })
  for (const blocked of [
    deps,
    setup({ edit: [herdId] }).deps,
    setup({ publish: ['!other:test'] }).deps,
    setup({ publish: [herdId] }, true).deps,
    setup({ publish: [herdId] }, false, false).deps,
  ]) {
    expect((await manageHerd(blocked, 'direct', receipt)).status).toBe(403)
  }
})

it('requires a current community publishing grant for managed agents too', async () => {
  const { deps } = readSetup()
  const managed = {
    matrix_user_id: persona,
    owner_user_id: owner,
    display_name: 'Agent',
    runtime_label: 'test',
    password_ciphertext: '',
    created_at: '',
    revoked_at: null,
    can_post_as_owner: true,
    owner_publish_token_ciphertext: 'cipher',
    owner_publish_device_id: null,
    owner_publish_dedicated: false,
    owner_herd_ids: [herdId],
  }
  deps.get = async () => managed
  expect((await manageHerd(deps, 'direct', receipt)).status).toBe(200)
  managed.owner_herd_ids = []
  expect(await manageHerd(deps, 'direct', receipt)).toEqual({ status: 403, error: 'grant_off' })
})

const carousel = [3, 1, 2].map((n) => ({
  base64: Buffer.from([255, 216, 255, n]).toString('base64'),
}))
const editImages = { ...receipt, action: 'edit', images: carousel } as const
function editFixture(mode = 'ok') {
  const { deps } = setup({ edit: [herdId] })
  const base = deps.fetch
  const current = {
    ...article.content,
    body: '# New revision  \nNext line',
    sensitive: true,
    contentWarning: 'Warning',
    images: [{ url: 'mxc://test/old' }],
  }
  const relation = { rel_type: 'm.replace', event_id: receipt.eventId }
  const previous = {
    ...article,
    event_id: '$previous',
    origin_server_ts: 110,
    content: { 'm.relates_to': relation, 'm.new_content': current },
  }
  const uploads: number[] = []
  const sends: Record<string, unknown>[] = []
  deps.fetch = async (url, init) => {
    const path = decodeURIComponent(new URL(String(url)).pathname)
    if (path.endsWith('/state') && mode !== 'rules') {
      const state = await (await base(url, init)).json()
      state
        .find((x: { type: string }) => x.type === 'au.heard.group.profile')
        .content.contentTypes.push('photos')
      return Response.json(state)
    }
    if (path.endsWith('/event/$article')) return Response.json(article)
    if (path.includes('/relations/')) {
      if (sends.length && mode === 'offline') return new Response(null, { status: 503 })
      const chunk: unknown[] = [previous]
      if (mode === 'changed' && uploads.length)
        chunk.push({ ...previous, event_id: '$newer', origin_server_ts: 112 })
      if (sends.length)
        chunk.push({
          ...article,
          event_id: '$edited',
          origin_server_ts: 120,
          content:
            mode === 'mismatch'
              ? { ...previous.content, 'm.new_content': { ...current, images: [] } }
              : sends[0],
        })
      return Response.json({ chunk })
    }
    if (path.endsWith('/upload')) {
      if (mode === 'failed' && uploads.length) return new Response(null, { status: 500 })
      const index = Number((init?.body as Uint8Array)[3])
      uploads.push(index)
      return Response.json({ content_uri: 'mxc://test/' + index })
    }
    if (path.includes('/send/')) {
      sends.push(JSON.parse(String(init?.body)))
      return Response.json({ event_id: '$edited' })
    }
    return base(url, init)
  }
  return { deps, uploads, sends, current, relation }
}
it.each(['ok', 'mismatch', 'offline'])(
  'replaces ordered images without rewriting the current article (%s)',
  async (mode) => {
    const { deps, uploads, sends, current, relation } = editFixture(mode)
    const result = await manageHerd(deps, 'direct', herdCommand.parse(editImages))
    expect(result).toMatchObject({
      status: 200,
      result: {
        applied: true,
        originalEventId: receipt.eventId,
        eventId: '$edited',
        editCheck: mode === 'ok' ? 'verified' : mode === 'offline' ? 'unverified' : 'mismatch',
      },
    })
    expect(JSON.stringify(result)).not.toContain('New revision')
    expect(uploads).toEqual([3, 1, 2])
    expect(sends).toHaveLength(1)
    expect(sends[0]).toMatchObject({
      'm.relates_to': relation,
      'm.new_content': { ...current, images: uploads.map((i) => ({ url: 'mxc://test/' + i })) },
    })
  },
)
it('keeps the latest images on a text-only edit and checks the original ID', async () => {
  const { deps, uploads, sends, current } = editFixture()
  expect(
    await manageHerd(
      deps,
      'direct',
      herdCommand.parse({ ...editImages, images: undefined, text: 'Updated' }),
    ),
  ).toMatchObject({ result: { editCheck: 'verified' } })
  expect(uploads).toEqual([])
  expect(sends[0]).toMatchObject({ 'm.new_content': { ...current, body: 'Updated' } })
})
it.each(['rules', 'failed', 'changed'])(
  'never sends after a blocked or interrupted replacement (%s)',
  async (mode) => {
    const { deps, uploads, sends } = editFixture(mode)
    expect(await manageHerd(deps, 'direct', herdCommand.parse(editImages))).toMatchObject({
      error:
        mode === 'rules' ? 'herd_rules' : mode === 'changed' ? 'post_changed' : 'upload_failed',
    })
    expect(sends).toEqual([])
    if (mode === 'rules') expect(uploads).toEqual([])
  },
)
it('rejects empty edits and malformed attachments before uploading', async () => {
  const { deps, sends, uploads } = editFixture()
  for (const images of [
    undefined,
    [],
    [...carousel, ...carousel, ...carousel],
    [{ path: '/local/file' }],
  ]) {
    expect(herdCommand.safeParse({ ...editImages, images }).success).toBe(false)
  }
  expect(
    await manageHerd(
      deps,
      'direct',
      herdCommand.parse({ ...editImages, images: [...carousel, { base64: '!!!' }] }),
    ),
  ).toMatchObject({ status: 400 })
  expect(sends).toEqual([])
  expect(uploads).toEqual([])
})
