import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ChatComposer, ChatMessageRow, SenderPortrait, senderRuns } from './room-chat'

const M = 60_000

describe('group chat sender runs', () => {
  it('groups consecutive messages from one sender within five minutes', () => {
    const runs = senderRuns([
      { sender: 'a', ts: 0 },
      { sender: 'a', ts: 1 * M },
      { sender: 'b', ts: 2 * M },
      { sender: 'a', ts: 3 * M },
      { sender: 'a', ts: 9 * M },
    ])
    expect(runs).toEqual([
      { first: true, last: false },
      { first: false, last: true },
      { first: true, last: true },
      { first: true, last: true },
      { first: true, last: true },
    ])
    expect(senderRuns([])).toEqual([])
  })

  it('a portrait opens the profile and names the person; a spacer keeps the run aligned', () => {
    const portrait = renderToStaticMarkup(
      createElement(SenderPortrait, {
        heard: null,
        userId: '@ann:heard',
        name: 'Ann Lee',
        mxc: null,
        onOpen: () => {},
      }),
    )
    expect(portrait).toContain('data-testid="sender-portrait"')
    expect(portrait).toContain('aria-label="View profile: Ann Lee"')
    const spacer = renderToStaticMarkup(
      <ChatMessageRow mine={false} portrait="spacer" continues>
        hi
      </ChatMessageRow>,
    )
    expect(spacer).toContain('chat-portrait')
    expect(spacer).not.toContain('data-testid="chat-portrait"')
    expect(spacer).toContain('continues')
    const dm = renderToStaticMarkup(<ChatMessageRow mine={false}>hi</ChatMessageRow>)
    expect(dm).not.toContain('chat-portrait')
  })

  it('the message bar is a labelled drop target', () => {
    const html = renderToStaticMarkup(
      createElement(ChatComposer, {
        roomId: 'r',
        text: '',
        sending: false,
        onChange: () => {},
        onSubmit: () => {},
        onPick: () => {},
        dragging: true,
      }),
    )
    expect(html).toContain('drop-target')
    expect(html).toContain('data-testid="drop-hint"')
    expect(html).toContain('Drop to send photos or videos')
    expect(html).toContain('You can also drop or paste photos and videos here.')
  })
})
