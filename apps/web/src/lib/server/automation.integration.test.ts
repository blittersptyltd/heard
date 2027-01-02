import { POST as requestLabel, GET as labels } from '@/app/api/account-labels/route'
import { expect, it, vi } from 'vitest'
import { PostgrestClient } from '@supabase/postgrest-js'
import { NextRequest } from 'next/server'
import { POST as report } from '@/app/api/reports/route'
import { GET, POST } from '@/app/api/operator/[workspace]/route'
import { POST as appeal } from '@/app/api/automation/route'
import { checkPublication, visibleRemote } from './automation'
import { createAdminClient } from './supabase-admin'
import { initialPolicy, reportReason } from '../automation'

const session = vi.hoisted(() => ({ actor: '@alex:local' }))
vi.mock('./matrix-auth', () => ({ whoIs: async () => session.actor }))
vi.mock('./env', () => ({ serverEnv: () => ({}) }))
vi.mock('./operator-access', () => ({ authorizeOperator: async () => 'owner:fixture' }))
vi.mock('./supabase-admin', () => ({
  createAdminClient: () =>
    new PostgrestClient('http://127.0.0.1:' + process.env.HEARD_DISPOSABLE_REST_PORT),
}))
// Only run with a fresh disposable database seeded with the fixture subscription.
it.skipIf(!/^\d{1,5}$/.test(process.env.HEARD_DISPOSABLE_REST_PORT ?? ''))(
  'serves missing provenance immediately, then adjudicates, appeals and pauses independently',
  async () => {
    const request = (body?: unknown) =>
      new NextRequest(
        'http://localhost/fixture',
        body
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            }
          : {},
      )
    const operator = async (workspace: string, body?: unknown) => {
      const response = await (body ? POST : GET)(request(body), {
        params: Promise.resolve({ workspace }),
      })
      const json = await response.json()
      expect(response.status, JSON.stringify(json)).toBe(200)
      return json
    }
    const queue = async () => (await operator('moderation')).items
    session.actor = ''
    expect((await labels(request())).status).toBe(401)
    expect((await requestLabel(request({ actor: '@river:local', kind: 'ai' }))).status).toBe(401)
    session.actor = '@alex:local'
    for (const invalid of [
      { actor: session.actor, kind: 'ai' },
      { actor: 'https://bad:credentials@town.example/path', kind: 'ai' },
      { actor: '@river:local', kind: 'person' },
      { actor: '@river:local', kind: 'ai', reporter_user_id: '@other:local' },
    ])
      expect((await requestLabel(request(invalid))).status).toBe(400)
    expect(await queue()).toEqual([])
    for (const target of ['https://town.example/a', '@river:local']) {
      const input = { actor: target, kind: 'automated' }
      expect((await requestLabel(request(input))).status).toBe(201)
      expect((await requestLabel(request(input))).status).toBe(200)
      expect((await operator('report-alerts')).items[0]).toMatchObject({
        subject: target,
        kind: 'report.created',
      })
      expect(await (await labels(request())).json()).toEqual([])
      const [report] = await queue()
      const review = {
        action: 'label.review',
        id: report.id,
        evidence: true,
        resolution: 'Verified public disclosure.',
        outcome: 'accountAutomated',
      }
      await operator('moderation', review)
      session.actor = '@other:local'
      expect(await (await labels(request())).json()).toEqual([{ actor: target, kind: 'automated' }])
      expect((await requestLabel(request({ ...input, kind: 'incorrect' }))).status).toBe(201)
      const [correction] = await queue()
      session.actor = '@alex:local'
      expect(correction.serverLabel).toBe('automated')
      await operator('moderation', { ...review, id: correction.id, outcome: 'clearLabel' })
      expect(await (await labels(request())).json()).toEqual([])
    }
    const actor = '@agent.weather:local'
    const photo = { actor: '@alex:local', post: true, origin: { declared: true, aiMedia: [0] } }
    const weather = { actor, post: true, scheduled: true, origin: { declared: true } }
    const settings = await operator('automation', {
      settings: { ...initialPolicy('heardme.app'), approved: [actor] },
      restart: false,
    })
    expect(await checkPublication(photo)).toBeUndefined()
    expect(await checkPublication(weather)).toBeUndefined()
    const strict = await operator('automation', {
      settings: { ...initialPolicy('blitters.heardme.app'), revision: settings.revision },
      restart: false,
    })
    expect(await checkPublication(photo)).toMatch(/AI-generated/)
    expect(await checkPublication(weather)).toMatch(/off/)
    const db = createAdminClient()
    const source = {
      p_sub: '00000000-0000-4000-8000-000000000001',
      p_activity: 'https://town.example/p',
      p_object: 'https://town.example/p',
      p_author: 'https://town.example/a',
      p_href: 'https://town.example/p',
      p_body: 'Our pier opens at nine.',
      p_published: new Date().toISOString(),
      p_changed: new Date().toISOString(),
      p_withdrawn: false,
      p_photos: [],
    }
    await db.rpc('activitypub_remote_event', source).throwOnError()
    const feed = async () =>
      visibleRemote((await db.from('activitypub_remote_posts').select('*').throwOnError()).data)
    expect(await feed()).toHaveLength(1)
    expect(await queue()).toHaveLength(0)
    const file = async (eventId: string, reportedUserId: string) =>
      expect(
        (
          await report(
            request({
              roomId: eventId.startsWith('https:') ? 'fediverse' : '!alerts:local',
              eventId,
              reportedUserId,
              reason: reportReason + ' · Source link provided',
              category: 'automation',
            }),
          )
        ).status,
      ).toBe(201)
    await file(source.p_object, source.p_author)
    const items = await queue()
    expect(items).toHaveLength(1)
    expect(items[0].reason).toContain(reportReason)
    expect(await feed()).toHaveLength(1)
    const decision = {
      action: 'review',
      id: items[0].id,
      outcome: 'restrict',
      resolution: 'Reviewed public source and confirmed automation.',
      evidence: true,
    }
    expect(
      (
        await POST(request({ ...decision, evidence: false }), {
          params: Promise.resolve({ workspace: 'moderation' }),
        })
      ).status,
    ).toBe(400)
    await operator('moderation', decision)
    expect(await feed()).toHaveLength(0)
    await db
      .rpc('heard_remote_disclosed', {
        ...source,
        p_activity: 'image',
        p_object: 'https://town.example/img',
        p_disclosure: { aiMedia: [0] },
      })
      .throwOnError()
    expect(await feed()).toHaveLength(0)
    const again = await operator('automation', {
      settings: { ...settings, revision: strict.revision },
      restart: false,
    })
    expect(await checkPublication(weather)).toMatch(/paused/)
    await operator('automation', { settings: again, restart: true })
    expect(await checkPublication(weather)).toBeUndefined()
    expect(await feed()).toHaveLength(1)
    await file('$weather', actor)
    const [row] = await queue()
    await operator('moderation', { ...decision, id: row.id, outcome: 'suspend' })
    expect(await checkPublication(weather)).toMatch(/suspended/)
    const unlisted = { actor: '@agent.traffic:local', service: true }
    expect(await checkPublication(unlisted)).toMatch(/approved/)
    const all = await operator('automation', {
      settings: { ...(await operator('automation')), automation: 'all' },
      restart: false,
    })
    expect(await operator('automation')).toMatchObject({ automation: 'all', approved: [actor] })
    expect(await checkPublication(unlisted)).toBeUndefined()
    expect(await checkPublication(weather)).toMatch(/suspended/)
    await operator('automation', { settings: { ...all, automation: 'approved' }, restart: false })
    expect(await checkPublication(unlisted)).toMatch(/approved/)
    await file('$other', actor)
    const [other] = await queue()
    await operator('moderation', { ...decision, id: other.id, outcome: 'restore' })
    expect(await checkPublication(weather)).toMatch(/suspended/)
    const ask = { appeal: row.id, reason: 'Weather alert was approved.' }
    expect((await appeal(request(ask))).status).toBe(404)
    await db
      .from('agents')
      .insert({
        matrix_user_id: actor,
        owner_user_id: '@owner:local',
        display_name: 'Weather',
        password_ciphertext: 'fixture',
      })
      .throwOnError()
    session.actor = '@owner:local'
    expect((await appeal(request(ask))).status).toBe(201)
    const [review] = await queue()
    await operator('moderation', { ...decision, id: review.id, outcome: 'reinstate' })
    expect(await checkPublication(weather)).toBeUndefined()
  },
)
