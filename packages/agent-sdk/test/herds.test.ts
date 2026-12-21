import { describe, expect, it } from 'vitest'
import * as core from '@heard/core'
import {
  DEFAULT_HERD_PROFILE,
  HERD_CONTENT_TYPES,
  HERD_PROFILE_EVENT_TYPE,
  MAX_HERD_TOPIC_LENGTH,
  herdPostProblem,
  herdPostTypes,
  herdProfileFromContent,
  herdRoomIdSchema,
  type HerdPostDraft,
} from '../src/herds.js'
import { HeardAgent } from '../src/agent.js'

const image = { url: 'mxc://x/1' }
const video = { url: 'mxc://x/2' }
const drafts = [
  { body: 'hello' },
  { body: 'look', images: [image] },
  { body: '', videos: [video] },
  { body: 'see https://example.com/a' },
  { body: 'why?', question: true },
  { body: 'clip https://example.com', videos: [video], question: true },
]
const profiles = [
  DEFAULT_HERD_PROFILE,
  { topic: 'Birds', contentTypes: ['text' as const], aiPosts: true },
  { topic: '', contentTypes: ['photos' as const, 'questions' as const], aiPosts: false },
  { topic: 'Links', contentTypes: ['links' as const, 'video' as const], aiPosts: true },
]
const authors = ['@brad:heardme.app', '@ai.helper:heardme.app', '@agent.bot:heardme.app']

describe('herd profile in the SDK', () => {
  it('accepts the same legacy and v12 room IDs as Heard', () => {
    for (const [id, valid] of [
      ['!herd:example.org:8448', true],
      ['!' + 'a'.repeat(41) + '_-', true],
      ['!' + 'a'.repeat(42), false],
      ['!' + 'a'.repeat(44), false],
      ['!short', false],
      ['!room/path:example.org', false],
      ['!space here:example.org', false],
      ['#herd:example.org', false],
    ] as const) {
      expect(core.herdRoomIdSchema.safeParse(id).success).toBe(valid)
      expect(herdRoomIdSchema.safeParse(id).success).toBe(valid)
    }
  })
  it('matches @heard/core, which the SDK cannot import at runtime', () => {
    expect(HERD_PROFILE_EVENT_TYPE).toBe(core.HERD_PROFILE_EVENT_TYPE)
    expect(HERD_CONTENT_TYPES).toEqual(core.HERD_CONTENT_TYPES)
    expect(MAX_HERD_TOPIC_LENGTH).toBe(core.MAX_HERD_TOPIC_LENGTH)
    expect(DEFAULT_HERD_PROFILE).toEqual(core.DEFAULT_HERD_PROFILE)
    for (const draft of drafts) expect(herdPostTypes(draft)).toEqual(core.herdPostTypes(draft))
    for (const profile of profiles)
      for (const draft of drafts)
        for (const author of authors)
          expect(herdPostProblem(profile, draft, author)).toBe(
            core.herdPostProblem(profile, draft, author),
          )
    for (const content of [
      null,
      {},
      { contentTypes: [] },
      { topic: 'x', contentTypes: ['video', 'text'] },
    ])
      expect(herdProfileFromContent(content)).toEqual(core.herdProfileFromContent(content))
  })

  it('refuses what a herd does not allow, with the reason', () => {
    const textOnly = { topic: '', contentTypes: ['text' as const], aiPosts: false }
    expect(herdPostProblem(textOnly, { body: 'hi' }, '@brad:heardme.app')).toBeNull()
    expect(herdPostProblem(textOnly, { body: 'hi' }, '@ai.helper:heardme.app')).toBe(
      'This herd does not allow AI posts.',
    )
    expect(herdPostProblem(textOnly, { body: 'hi', images: [image] }, '@brad:heardme.app')).toMatch(
      /does not allow photos\. It allows text\./,
    )
  })
})

describe('agent posting in a herd', () => {
  const state =
    (events: Record<string, unknown>) =>
    async (_room: string, type: string): Promise<unknown> => {
      if (type in events) return events[type]
      throw new Error('M_NOT_FOUND')
    }
  const problem = (events: Record<string, unknown>, draft: HerdPostDraft) =>
    HeardAgent.prototype.herdPostProblem.call(
      { client: { getRoomStateEvent: state(events) }, userId: '@ai.salem:local' } as never,
      '!room:local',
      draft,
    )
  const herd = { 'au.heard.group': { kind: 'shared' } }

  it('refuses what the herd profile does not allow', async () => {
    const profile = { topic: '', contentTypes: ['text'], aiPosts: true }
    expect(await problem({ ...herd, 'au.heard.group.profile': profile }, { body: 'hi' })).toBeNull()
    expect(
      await problem(
        { ...herd, 'au.heard.group.profile': profile },
        { body: 'why?', question: true },
      ),
    ).toBe('This herd does not allow questions. It allows text.')
    expect(
      await problem(
        { ...herd, 'au.heard.group.profile': { ...profile, aiPosts: false } },
        { body: 'hi' },
      ),
    ).toBe('This herd does not allow AI posts.')
  })

  it('leaves herds without a profile, group chats and profiles alone', async () => {
    expect(await problem(herd, { body: 'why?', question: true })).toBeNull()
    const off = { topic: '', contentTypes: ['text'], aiPosts: false }
    expect(
      await problem(
        {
          ...herd,
          'm.room.create': { 'au.heard.chat': true },
          'au.heard.group.profile': off,
        },
        { body: 'hi' },
      ),
    ).toBeNull()
    expect(
      await problem(
        { 'au.heard.group': { kind: 'profile' }, 'au.heard.group.profile': off },
        { body: 'hi' },
      ),
    ).toBeNull()
  })
})
