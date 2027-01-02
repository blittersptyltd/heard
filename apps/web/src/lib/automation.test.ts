import { describe, expect, it } from 'vitest'
import { initialPolicy, refusal, transition, display, labels, policyInput } from './automation'
import { preserveDisclosure, revisionDisclosure } from '@/lib/post-metadata'
const weather = '@agent.weather:town.example'
const heard = { ...initialPolicy('heardme.app'), approved: [weather] }
const blitters = initialPolicy('blitters.heardme.app')
const photo = {
  actor: '@author:town.example',
  post: true,
  origin: { aiMedia: [0], declared: true },
}
const forecast = {
  actor: weather,
  post: true,
  scheduled: true,
  origin: { automated: true, declared: true },
}
describe('independent owner policy', () => {
  it('applies each installation to identical material', () => {
    expect(refusal(heard, photo)).toBeUndefined()
    expect(labels(photo.origin)).toEqual(['AI-generated media 1'])
    expect(refusal(blitters, photo)).toMatch(/AI-generated/)
    expect(refusal(heard, forecast)).toBeUndefined()
    expect(refusal(blitters, forecast)).toMatch(/off/)
    expect(
      refusal(
        { ...blitters, automation: 'approved', paused: false, approved: [weather] },
        forecast,
      ),
    ).toBeUndefined()
    expect(refusal(heard, { ...forecast, actor: '@agent.other:town.example' })).toMatch(/approved/)
    for (const policy of [heard, blitters]) {
      expect(display(policy, {})).toEqual({ visible: true, origin: {} })
      expect(
        display(
          policy,
          {},
          {
            outcome: 'restrict',
            reported_user_id: 'x',
            resolution: 'reviewed',
            event_id: 'a',
            media: null,
          },
        ).visible,
      ).toBe(false)
    }
  })
  it('allows unlisted services, scheduled posts and replies only in all mode', () => {
    const all = policyInput.parse({ ...heard, automation: 'all', approved: [] })
    for (const publication of [
      forecast,
      { actor: photo.actor, service: true },
      { actor: photo.actor, scheduled: true },
      { actor: photo.actor, origin: { automated: true } },
      { actor: photo.actor, origin: { assistant: true } },
    ]) {
      expect(refusal(all, publication)).toBeUndefined()
      expect(refusal(all, publication, true)).toMatch(/suspended/)
      expect(refusal({ ...all, automation: 'approved' }, publication)).toMatch(/approved/)
    }
    expect(policyInput.safeParse({ ...all, automation: '*' }).success).toBe(false)
  })
  it('keeps pauses, AI restrictions and declarations independent of all mode', () => {
    const paused = transition(blitters, { ...blitters, automation: 'all', paused: false }, false)
    expect(refusal(paused, forecast)).toMatch(/paused/)
    const active = transition(paused, paused, true)
    expect(refusal(active, forecast)).toBeUndefined()
    expect(refusal(active, { ...forecast, builtIn: true })).toMatch(/Built-in AI/)
    expect(refusal(active, { ...forecast, origin: photo.origin })).toMatch(/AI-generated/)
    expect(refusal(active, { ...forecast, origin: {} })).toMatch(/Declare/)
    expect(refusal(transition(active, blitters, true), forecast)).toMatch(/off/)
  })
  it('checks the declaration independently of how someone posts', () => {
    expect(refusal(blitters, { actor: photo.actor, post: true })).toMatch(/Declare/)
    expect(
      refusal(blitters, { actor: photo.actor, post: true, origin: { declared: true } }),
    ).toBeUndefined()
    expect(refusal(blitters, { actor: photo.actor })).toBeUndefined()
    expect(refusal(heard, { actor: photo.actor, origin: { assistant: true } })).toMatch(/approved/)
    expect(refusal(heard, forecast, true)).toMatch(/suspended/)
    expect(policyInput.safeParse({ ...heard, approved: ['*'] }).success).toBe(false)
  })
  it('pauses queued work even after re-enabling until explicitly restarted', () => {
    const off = transition(heard, { ...heard, automation: 'off' }, true)
    const still = transition(off, heard, false)
    const running = transition(still, heard, true)
    expect(refusal(off, forecast)).toMatch(/off/)
    expect(refusal(still, forecast)).toMatch(/paused/)
    expect(refusal(running, forecast)).toBeUndefined()
    expect(running.revision).toBe(3)
  })
  it('keeps provenance through an edit without relabelling the caption', () => {
    const origin = preserveDisclosure(
      { assistant: true, aiMedia: [0] },
      { assistant: false, aiMedia: [] },
    )
    expect(labels(origin!)).toEqual(['Published with a Heard assistant', 'AI-generated media 1'])
  })
})

it('tracks generated work by attachment through reordered, removed and intermediate edits', () => {
  const a = { url: 'mxc://test/a' },
    b = { url: 'mxc://test/b' }
  const edits = [{ images: [a, b] }, { images: [a, b], disclosure: { aiMedia: [1] } }]
  expect(revisionDisclosure({ images: [b, a] }, edits)?.aiMedia).toEqual([0])
  expect(revisionDisclosure({ images: [a] }, edits)?.aiMedia).toEqual([])
})
