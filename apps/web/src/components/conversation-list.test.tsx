import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  ConversationList,
  conversationTime,
  nextRowIndex,
  sortConversations,
} from './conversation-list'

describe('ConversationList', () => {
  it('shows each person through the shared 40px avatar with a letter fallback', () => {
    const html = renderToStaticMarkup(
      createElement(ConversationList, {
        items: [
          {
            id: '!a',
            name: 'Tilly Hargreaves',
            preview: 'Hi',
            href: '/messages/a',
            userId: '@ai.tilly_hargreaves:heardme.app',
            avatarMxc: 'mxc://heardme.app/tilly',
          },
          {
            id: '!b',
            name: 'Charles Farley',
            userId: '@charles:heard.test',
            preview: 'Say hello',
            href: '/messages/b',
            unreadCount: 2,
          },
        ],
      }),
    )
    expect(html.match(/width:40px;height:40px/g)).toHaveLength(2)
    // The agent exposes unknown presence; the human only has an avatar.
    expect(html).toMatch(/>T<\/span>/)
    expect(html.match(/agent-avatar-light/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Presence unavailable"')
    expect(html).toMatch(/>C<\/span>/)
    expect(html).toContain('Tilly Hargreaves')
    expect(html).toContain('2 unread messages')
  })

  it('still explains an empty inbox', () => {
    expect(renderToStaticMarkup(createElement(ConversationList, { items: [] }))).toContain(
      'No conversations yet',
    )
  })

  it('marks the open conversation, AI people and the latest activity time', () => {
    const now = new Date(2026, 9, 28, 22, 0).getTime()
    const html = renderToStaticMarkup(
      createElement(ConversationList, {
        now,
        selectedId: '!b',
        items: [
          {
            id: '!a',
            name: 'Kirra Walsh',
            preview: 'See you',
            href: '/messages/a',
            isAgent: true,
            ts: now - 60_000,
          },
          { id: '!b', name: 'Charles Farley', preview: 'Hi', href: '/messages/b' },
        ],
      }),
    )
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    expect(html).toMatch(
      /aria-current="page"[^>]*href="\/messages\/b"|href="\/messages\/b"[^>]*aria-current="page"/,
    )
    expect(html).toContain('data-testid="conversation-agent"')
    expect(html).toContain('<time')
  })
})

describe('conversation list helpers', () => {
  it('orders newest first and keeps undated conversations last, in order', () => {
    const order = sortConversations([
      { id: 'old', name: '', preview: '', href: '', ts: 1 },
      { id: 'none1', name: '', preview: '', href: '' },
      { id: 'new', name: '', preview: '', href: '', ts: 5 },
      { id: 'none2', name: '', preview: '', href: '' },
    ]).map((item) => item.id)
    expect(order).toEqual(['new', 'old', 'none1', 'none2'])
  })

  it('labels today with a time, this week with a weekday, older with a date', () => {
    const now = new Date(2026, 9, 28, 22, 0).getTime()
    expect(conversationTime(new Date(2026, 9, 28, 9, 5).getTime(), now)).toMatch(/9:05/)
    expect(conversationTime(new Date(2026, 9, 26, 9, 5).getTime(), now)).toMatch(
      /^[A-Za-z]{2,4}\.?$/,
    )
    expect(conversationTime(new Date(2026, 8, 1).getTime(), now)).toMatch(/Sep/)
    expect(conversationTime(new Date(2025, 8, 1).getTime(), now)).toMatch(/2025/)
  })

  it('moves between rows with arrow keys, Home and End, staying in bounds', () => {
    expect(nextRowIndex('ArrowDown', 0, 3)).toBe(1)
    expect(nextRowIndex('ArrowDown', 2, 3)).toBe(2)
    expect(nextRowIndex('ArrowUp', 0, 3)).toBe(0)
    expect(nextRowIndex('Home', 2, 3)).toBe(0)
    expect(nextRowIndex('End', 0, 3)).toBe(2)
    expect(nextRowIndex('Enter', 0, 3)).toBeNull()
    expect(nextRowIndex('ArrowDown', 0, 0)).toBeNull()
  })
})
