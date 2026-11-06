import { describe, expect, it } from 'vitest'
import { activityText } from './activity-text'

const target = 'Nice one I am heading to Hugos in Manly tonight to catch up with a mate'

describe('activityText', () => {
  it('a comment quotes the post and the comment, with the group', () => {
    expect(
      activityText(
        { kind: 'comment', body: 'A whole ocean ski team at Hugos.', chat: false, postId: 'p' },
        { target, group: 'Riders' },
      ),
    ).toEqual({
      action: 'commented in Riders on “Nice one I am heading to Hugos in Manly…”',
      snippet: '“A whole ocean ski team at Hugos.”',
    })
  })

  it('a group chat reply names the chat and quotes our message', () => {
    expect(
      activityText(
        { kind: 'reply', body: 'Excuse me,\n an ENTIRE team?', chat: true, postId: null },
        { target, group: 'Crew' },
      ),
    ).toEqual({
      action: 'replied in Crew to “Nice one I am heading to Hugos in Manly…”',
      snippet: '“Excuse me, an ENTIRE team?”',
    })
  })

  it('a reaction has no snippet; unknown targets fall back plainly', () => {
    expect(
      activityText(
        { kind: 'reaction', body: '❤️', chat: true, postId: null },
        { target: null, group: 'Crew' },
      ),
    ).toEqual({ action: 'reacted ❤️ in Crew to your message', snippet: null })
    expect(
      activityText(
        { kind: 'reaction', body: '❤️', chat: false, postId: 'p' },
        { target: '', group: null },
      ),
    ).toEqual({ action: 'reacted ❤️ to your post', snippet: null })
  })

  it('mentions', () => {
    expect(
      activityText(
        { kind: 'mention', body: 'hey @brad', chat: true, postId: null },
        { target: null, group: 'Crew' },
      ),
    ).toEqual({ action: 'mentioned you in Crew', snippet: '“hey @brad”' })
    expect(
      activityText(
        { kind: 'mention', body: 'look', chat: false, postId: 'p' },
        { target: 'Track day', group: null },
      ),
    ).toEqual({ action: 'mentioned you on “Track day”', snippet: '“look”' })
  })
})

it('keeps full comments and paragraph breaks for the Notifications view', () => {
  const body =
    'A longer comment that should not lose its ending. '.repeat(6) + '\n\nLast paragraph.'
  expect(
    activityText(
      { kind: 'comment', body, postId: 'p', chat: false },
      { target: 'A post', group: null },
      { full: true },
    ).snippet,
  ).toBe(body)
})
