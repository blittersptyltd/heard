import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { PATCH } from './route'

const { who, creator, db } = vi.hoisted(() => ({ who: vi.fn(), creator: vi.fn(), db: vi.fn() }))
vi.mock('@/lib/server/matrix-auth', () => ({ whoIs: who }))
vi.mock('@/lib/server/group-authority', () => ({ sharedGroupCreator: creator }))
vi.mock('@/lib/server/supabase-admin', () => ({ createAdminClient: db }))

const roomId = '!room:local'
const imageMxc = 'mxc://local/new'
const change = (body: unknown) =>
  PATCH(
    new NextRequest('https://example.org/api/group-directory', {
      method: 'PATCH',
      headers: { authorization: 'Bearer fixture' },
      body: JSON.stringify(body),
    }),
  )
const query = {
  from: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  single: vi.fn(),
}
beforeEach(() => {
  vi.clearAllMocks()
  db.mockReturnValue(query)
  who.mockResolvedValue('@owner:local')
  creator.mockResolvedValue('@owner:local')
})

it('restricts changes to the signed-in community creator', async () => {
  who.mockResolvedValueOnce(null).mockResolvedValueOnce('@member:local')
  expect((await change({ roomId, imageMxc })).status).toBe(401)
  expect((await change({ roomId, imageMxc })).status).toBe(403)
  expect(db).not.toHaveBeenCalled()
})
it('rejects non-media URLs, missing image values and unrelated changes', async () => {
  for (const input of [
    { roomId, imageMxc: 'https://example.org/a.jpg' },
    { roomId },
    { roomId, imageMxc, listed: true },
  ]) {
    expect((await change(input)).status).toBe(400)
  }
  expect(db).not.toHaveBeenCalled()
})
it.each([imageMxc, null])(
  'writes only the image and confirms the stored value %s',
  async (value) => {
    query.single.mockResolvedValueOnce({ data: { image_mxc: value }, error: null })
    const result = await change({ roomId, imageMxc: value })
    expect(result.status).toBe(200)
    expect(await result.json()).toEqual({ imageMxc: value })
    expect(creator).toHaveBeenCalledWith('Bearer fixture', roomId)
    expect(query.from).toHaveBeenCalledWith('group_directory')
    expect(query.eq).toHaveBeenCalledWith('room_id', roomId)
    expect(query.update).toHaveBeenCalledWith({ image_mxc: value })
  },
)
it('does not report success for an error, missing listing or stale image', async () => {
  for (const data of [{ error: {} }, { data: null }, { data: { image_mxc: 'mxc://local/old' } }]) {
    query.single.mockResolvedValueOnce(data)
    expect((await change({ roomId, imageMxc })).status).toBe(503)
  }
})
