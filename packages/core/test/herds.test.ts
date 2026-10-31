import { describe, expect, it } from 'vitest'
import type { Room } from 'matrix-js-sdk'
import {
  DEFAULT_HERD_PROFILE,
  HERD_PROFILE_EVENT_TYPE,
  herdPostProblem,
  herdPostTypes,
  herdProfile,
  herdProfileFromContent,
  herdRoomPostProblem,
  isHerd,
} from '../src/index.js'

function room(state: Record<string, unknown>, ts = 1000): Room {
  return {
    currentState: {
      getStateEvents: (type: string) =>
        type in state
          ? { getContent: () => state[type], getTs: () => ts, getSender: () => '@a:x' }
          : null,
    },
  } as unknown as Room
}

const herd = (profile?: unknown) =>
  room({
    'au.heard.group': { kind: 'shared', version: 1 },
    'm.room.create': {},
    ...(profile ? { [HERD_PROFILE_EVENT_TYPE]: profile } : {}),
  })

describe('herd profile', () => {
  it('defaults to allow everything, including for invalid content', () => {
    expect(herdProfile(herd())).toEqual(DEFAULT_HERD_PROFILE)
    expect(herdProfileFromContent({ topic: 'x', contentTypes: [], aiPosts: true })).toEqual(
      DEFAULT_HERD_PROFILE,
    )
  })
  it('keeps content types in canonical order', () => {
    expect(
      herdProfileFromContent({ topic: ' Birds ', contentTypes: ['video', 'text'], aiPosts: false }),
    ).toEqual({ topic: 'Birds', contentTypes: ['text', 'video'], aiPosts: false })
  })
  it('a Messages group chat is not a herd', () => {
    expect(isHerd(herd())).toBe(true)
    expect(
      isHerd(
        room({
          'au.heard.group': { kind: 'shared', version: 1 },
          'm.room.create': { 'au.heard.chat': true },
        }),
      ),
    ).toBe(false)
    expect(isHerd(room({ 'au.heard.group': { kind: 'profile', version: 1 } }))).toBe(false)
  })
})

describe('herd post rules', () => {
  it('classifies posts: captions ride with media, links count, questions are explicit', () => {
    expect(herdPostTypes({ body: 'hello' })).toEqual(['text'])
    expect(herdPostTypes({ body: 'caption', images: [{}] })).toEqual(['photos'])
    expect(herdPostTypes({ body: 'see https://example.com' })).toEqual(['links'])
    expect(herdPostTypes({ body: 'why?', question: true })).toEqual(['questions'])
    expect(herdPostTypes({ body: '', videos: [{}], images: [{}] })).toEqual(['photos', 'video'])
  })
  it('refuses disallowed types and AI posts with a readable reason', () => {
    const textOnly = { topic: '', contentTypes: ['text' as const], aiPosts: false }
    expect(herdPostProblem(textOnly, { body: 'hi' }, '@ann:x')).toBeNull()
    expect(herdPostProblem(textOnly, { body: 'hi', images: [{}] }, '@ann:x')).toBe(
      'This herd does not allow photos. It allows text.',
    )
    expect(herdPostProblem(textOnly, { body: 'hi' }, '@ai.salem:x')).toBe(
      'This herd does not allow AI posts.',
    )
    expect(herdPostProblem(DEFAULT_HERD_PROFILE, { body: 'hi' }, '@agent.brad.bot:x')).toBeNull()
  })
  it('only herds refuse posts', () => {
    const profile = { topic: '', contentTypes: ['text'], aiPosts: false }
    expect(herdRoomPostProblem(herd(profile), { body: 'x' }, '@ai.a:x')).toMatch(/AI posts/)
    expect(
      herdRoomPostProblem(
        room({
          'au.heard.group': { kind: 'shared', version: 1 },
          'm.room.create': { 'au.heard.chat': true },
          [HERD_PROFILE_EVENT_TYPE]: profile,
        }),
        { body: 'x' },
        '@ai.a:x',
      ),
    ).toBeNull()
  })
})
