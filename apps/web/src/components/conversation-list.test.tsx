import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ConversationList } from './conversation-list'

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
            preview: 'Say hello',
            href: '/messages/b',
            unreadCount: 2,
          },
        ],
      }),
    )
    expect(html.match(/width:40px;height:40px/g)).toHaveLength(2)
    // Until the picture loads (or when there is none) the initial shows, inside a decorative wrapper.
    expect(html).toMatch(/aria-hidden="true"[^>]*><span style="width:40px;height:40px"[^>]*>T</)
    expect(html).toMatch(/>C<\/span>/)
    expect(html).toContain('Tilly Hargreaves')
    expect(html).toContain('2 unread messages')
  })

  it('still explains an empty inbox', () => {
    expect(renderToStaticMarkup(createElement(ConversationList, { items: [] }))).toContain(
      'No conversations yet',
    )
  })
})
