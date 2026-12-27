import { beforeEach, describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/heard/people/route'
import { discoverySettingsSchema } from './discovery-settings'
import { publicPeople, peerPeople } from './heard-discovery'
import { fediverseHandle, peopleQuery, personName } from '../fediverse-handle'
const mocks = vi.hoisted(() => ({
  directory: vi.fn(),
  discover: vi.fn(),
  pilot: vi.fn(),
  exchange: vi.fn(),
  who: vi.fn(),
  rpc: vi.fn(),
  settings: vi.fn(),
  rows: vi.fn(),
  federated: vi.fn(),
}))
vi.mock('./public-profile', () => ({ localDirectory: mocks.directory }))
vi.mock('./activitypub/actors', () => ({
  discoverActor: mocks.discover,
  isProfileName: (s: string) => /^[a-z0-9_]+$/.test(s),
}))
vi.mock('./activitypub/protocol', () => ({ domain: 'home.example' }))
vi.mock('./activitypub/store', () => ({ pilot: mocks.pilot, federationEnabled: mocks.federated }))
vi.mock('./activitypub/transport', () => ({ exchange: mocks.exchange }))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.who }))
vi.mock('./supabase-admin', () => ({
  createAdminClient: () => ({
    maybeSingle: mocks.settings,
    rpc: mocks.rpc,
    from() {
      return this
    },
    select() {
      return this
    },
    eq() {
      return this
    },
    in() {
      return this
    },
    throwOnError: mocks.rows,
  }),
}))
const peers = ['east.example', 'west.example']
const req = (body: object) =>
  new NextRequest('https://home.example/api/heard/people', {
    method: 'POST',
    body: JSON.stringify(body),
  })
const packet = (people: unknown[]) =>
  Buffer.from(JSON.stringify({ version: 1, people, partial: false }))
const alex = { username: 'alex', name: 'Alex Green' }
beforeEach(() => {
  vi.resetAllMocks()
  mocks.settings.mockResolvedValue({ data: { discoverable: true, peers } })
  mocks.federated.mockReturnValue(true)
  mocks.rpc.mockResolvedValue({ data: true })
  mocks.rows.mockResolvedValue({ data: [] })
  mocks.who.mockResolvedValue('@me:home.example')
})
describe('Heard discovery', () => {
  it('only shares configured search destinations with signed-in local members', async () => {
    const request = new NextRequest('https://home.example/api/heard/people?servers=1')
    mocks.who.mockResolvedValueOnce(null)
    expect((await GET(request)).status).toBe(401)
    expect(await (await GET(request)).json()).toEqual({ peers })
  })
  it('shows the full address and keeps local handles local', () => {
    expect(fediverseHandle('@ai.summer:west.example')).toBe('@ai.summer@west.example')
    expect(peopleQuery('@alex@home.example', '@me:home.example')).toEqual({
      term: 'alex',
      remote: false,
    })
    expect(peopleQuery('alex@west.example', '@me:home.example')).toEqual({
      term: 'alex@west.example',
      remote: true,
    })
    expect(personName('@alex@west.example')).toBe('')
    expect(personName('https://site.example')).toBe('')
    expect(personName('Ángel López')).toBe('Ángel López')
  })
  it('limits peer domains and rejects arbitrary URLs, local addresses and self', () => {
    const parse = (peers: string[]) =>
      discoverySettingsSchema.safeParse({ discoverable: false, peers })
    for (const invalid of [
      'HOME.example',
      '1.2.3.4',
      'localhost',
      'https://west.example',
      'user@other.example',
    ])
      expect(parse([invalid]).success).toBe(false)
    expect(parse(['East.example', 'east.example', 'west.example']).data?.peers).toEqual(peers)
    expect(parse(['a.test', 'b.test', 'c.test', 'd.test', 'e.test']).success).toBe(false)
  })
  it('keeps publishing and searching independent, with no directory by default', async () => {
    const url = 'https://home.example/api/heard/people?q=alex'
    mocks.settings
      .mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: { discoverable: false, peers } })
    expect((await GET(new NextRequest(url))).status).toBe(404)
    expect((await GET(new NextRequest(url))).status).toBe(404)
    expect(mocks.directory).not.toHaveBeenCalled()
    mocks.settings.mockResolvedValueOnce({ data: { discoverable: true, peers: [] } })
    mocks.directory.mockResolvedValueOnce([])
    expect((await GET(new NextRequest(url))).status).toBe(200)
  })
  it('only returns matching public actors and never relays incoming search terms', async () => {
    mocks.directory.mockResolvedValue(
      ['alex', 'private', 'disabled', 'error', 'unrelated']
        .map((u) => ({
          user_id: '@' + u + ':home.example',
          display_name: u === 'unrelated' ? 'Jo' : 'Alex Green',
        }))
        .concat([{ user_id: '@alex:elsewhere.example', display_name: 'Alex' }]),
    )
    mocks.discover.mockImplementation(async (u) => {
      if (u === 'private') return null
      if (u === 'error') throw Error()
      return {
        actor: { kind: 'Person', room_id: 'room' },
        profile: { userId: '@' + u + ':home.example' },
      }
    })
    mocks.pilot.mockImplementation(async (u) =>
      u === 'disabled' ? { enabled: false, room_id: 'room' } : null,
    )
    expect(await publicPeople('alex')).toEqual({ version: 1, people: [alex], partial: true })
    expect(mocks.exchange).not.toHaveBeenCalled()
  })
  it('binds links to the configured host, merges follow status and survives a peer outage', async () => {
    const actor = 'https://east.example/ap/alex'
    const subscription = { actor, id: 'abc', state: 'accepted', handle: 'alex@east.example' }
    mocks.rows.mockResolvedValue({ data: [subscription] })
    mocks.exchange
      .mockResolvedValueOnce(
        packet([{ ...alex, actor: 'https://bad.example/', profile: 'https://bad.example/' }, alex]),
      )
      .mockRejectedValueOnce(Error())
    expect(await peerPeople('me', 'Alex Green', peers)).toEqual({
      accounts: [
        {
          actor,
          handle: 'alex@east.example',
          name: 'Alex Green',
          profile: 'https://east.example/u/alex',
          subscription,
        },
      ],
      partial: true,
    })
    expect(mocks.exchange).toHaveBeenCalledWith(
      'https://east.example/api/heard/people?q=Alex+Green',
      null,
    )
  })
  it('keeps identical names on two hosts separate', async () => {
    mocks.exchange.mockResolvedValue(packet([alex]))
    const res = await POST(req({ q: 'Alex', servers: peers }))
    expect((await res.json()).accounts.map((a: { handle: string }) => a.handle)).toEqual([
      'alex@east.example',
      'alex@west.example',
    ])
  })
  it('rejects a peer supplying a foreign address', async () => {
    mocks.exchange.mockResolvedValue(packet([{ ...alex, username: 'alex@foreign.example' }]))
    expect(await peerPeople('me', 'Alex', peers)).toEqual({ accounts: [], partial: true })
  })
  it('fails closed when disabled, unauthenticated, stale or throttled', async () => {
    const body = { q: 'Alex', servers: peers }
    mocks.federated.mockReturnValueOnce(false)
    expect(
      (await GET(new NextRequest('https://home.example/api/heard/people?q=Alex'))).status,
    ).toBe(404)
    mocks.who.mockResolvedValueOnce(null)
    expect((await POST(req(body))).status).toBe(401)
    expect((await POST(req({ ...body, servers: ['unknown.example'] }))).status).toBe(409)
    expect((await POST(req({ ...body, q: 'alex@east.example' }))).status).toBe(400)
    mocks.rpc.mockResolvedValueOnce({ data: false })
    expect((await POST(req(body))).status).toBe(429)
    expect(mocks.exchange).not.toHaveBeenCalled()
    expect(mocks.directory).not.toHaveBeenCalled()
  })
})
