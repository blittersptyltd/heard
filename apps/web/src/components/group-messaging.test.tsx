import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Contact } from '@/lib/client/group-chat'
import { NewMessageMenu, placeMenu } from './new-message-menu'
import { GroupMemberPicker } from './group-member-picker'
import { GroupDetailsStep, acceptablePicture } from './group-details-step'
import { NewGroupDialog } from './new-group-dialog'

const contacts: Contact[] = [
  { userId: '@ann:x', name: 'Ann', avatarMxc: null, isAgent: false },
  { userId: '@ai.tilly:x', name: 'Tilly', avatarMxc: null, isAgent: true },
]
const noop = () => {}

describe('NewMessageMenu', () => {
  it('is a closed, round 44px + button named New message with menu semantics', () => {
    const html = renderToStaticMarkup(
      createElement(NewMessageMenu, { heard: null, contacts, onNewGroup: noop, onPick: noop }),
    )
    expect(html).toContain('aria-label="New message"')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('h-11 w-11')
    expect(html).toContain('heard-glass-action')
    expect(html).not.toContain('role="menu"')
  })

  it('opens with New group chat first, then connections with an AI tag', () => {
    const html = renderToStaticMarkup(
      createElement(NewMessageMenu, {
        heard: null,
        contacts,
        onNewGroup: noop,
        onPick: noop,
        defaultOpen: true,
      }),
    )
    expect(html).toContain('role="menu"')
    expect(html).toContain('aria-label="Search connections"')
    const items = [...html.matchAll(/role="menuitem"/g)]
    expect(items).toHaveLength(3)
    expect(html).toContain('New group chat')
    expect(html.indexOf('New group chat')).toBeLessThan(html.indexOf('Ann'))
    expect(html).toContain('data-testid="contact-agent"')
  })
})

describe('GroupMemberPicker', () => {
  it('asks for at least one person, then counts and chips the picked ones', () => {
    const empty = renderToStaticMarkup(
      createElement(GroupMemberPicker, {
        heard: null,
        contacts,
        selected: new Set<string>(),
        onToggle: noop,
        query: '',
        onQuery: noop,
        searchId: 's',
      }),
    )
    expect(empty).toContain('Choose at least one person.')
    const picked = renderToStaticMarkup(
      createElement(GroupMemberPicker, {
        heard: null,
        contacts,
        selected: new Set(['@ann:x']),
        onToggle: noop,
        query: '',
        onQuery: noop,
        searchId: 's',
      }),
    )
    expect(picked).toContain('1 person selected')
    expect(picked).toContain('<span class="sr-only">Remove </span>Ann')
  })

  it('shows the handle as a second line only for contacts whose names clash', () => {
    const html = renderToStaticMarkup(
      createElement(GroupMemberPicker, {
        heard: null,
        contacts: [
          {
            userId: '@ai.salem_silva:x',
            name: 'Salem Silva',
            avatarMxc: null,
            isAgent: true,
            handle: '@ai.salem_silva',
          },
          {
            userId: '@salem:x',
            name: 'Salem Silva',
            avatarMxc: null,
            isAgent: false,
            handle: '@salem',
          },
          { userId: '@ann:x', name: 'Ann', avatarMxc: null, isAgent: false },
        ],
        selected: new Set<string>(),
        onToggle: noop,
        query: '',
        onQuery: noop,
        searchId: 's',
      }),
    )
    expect(html).toContain('>@ai.salem_silva</span>')
    expect(html).toContain('>@salem</span>')
    expect(html).not.toContain('(@')
    expect(html).not.toContain('>@ann</span>')
  })

  it('disables further agents at the cap and says why', () => {
    const agents: Contact[] = Array.from({ length: 9 }, (_, i) => ({
      userId: `@ai.a${i}:x`,
      name: `Agent ${i}`,
      avatarMxc: null,
      isAgent: true,
    }))
    const html = renderToStaticMarkup(
      createElement(GroupMemberPicker, {
        heard: null,
        contacts: agents,
        selected: new Set(agents.slice(0, 8).map((a) => a.userId)),
        onToggle: noop,
        query: '',
        onQuery: noop,
        searchId: 's',
      }),
    )
    expect(html).toContain('A group chat can have up to 8 AI agents')
    expect([...html.matchAll(/disabled=""/g)]).toHaveLength(1)
  })
})

describe('GroupDetailsStep', () => {
  it('has an optional picture button and a required 64-character name', () => {
    const html = renderToStaticMarkup(
      createElement(GroupDetailsStep, {
        name: '',
        onName: noop,
        picture: null,
        onPicture: noop,
        memberNames: ['Ann', 'Tilly'],
        nameId: 'n',
      }),
    )
    expect(html).toContain('Add <span class="sr-only">group chat </span>picture')
    expect(html).toContain('required=""')
    expect(html).toContain('maxLength="64"')
    expect(html).toContain('With you and 2 others: Ann, Tilly')
  })

  it('accepts still photos only', () => {
    const file = (type: string, size = 10) => new File([new Uint8Array(size)], 'x', { type })
    expect(acceptablePicture(file('image/jpeg'))).toBeNull()
    expect(acceptablePicture(file('image/gif'))).toMatch(/still photo/)
    expect(acceptablePicture(file('video/mp4'))).toMatch(/still photo/)
  })
})

describe('NewGroupDialog', () => {
  it('is a modal dialog whose Next stays disabled until someone is picked', () => {
    const html = renderToStaticMarkup(
      createElement(NewGroupDialog, {
        heard: null,
        contacts,
        onClose: noop,
        onCreate: async () => {},
      }),
    )
    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-modal="true"')
    expect(html).toMatch(/<button type="button" disabled=""[^>]*>Next<\/button>/)
  })
})

describe('placeMenu', () => {
  const vp = (width: number, height = 900) => ({ width, height })
  it('end-aligns under the + button when it fits', () => {
    const p = placeMenu({ top: 40, bottom: 84, left: 600, right: 644 }, vp(1280))
    expect(p).toMatchObject({ top: 88, left: 644 - 352, width: 352 })
  })
  it('opens to the right instead of off the left edge (narrow list column)', () => {
    const p = placeMenu({ top: 40, bottom: 84, left: 204, right: 248 }, vp(1280))
    expect(p.left).toBe(204)
    expect(p.left + p.width).toBeLessThanOrEqual(1280 - 8)
  })
  it('stays inside a 390px phone with an 8px margin and fits the height below', () => {
    const p = placeMenu({ top: 60, bottom: 104, left: 330, right: 374 }, vp(390, 844))
    expect(p.left).toBeGreaterThanOrEqual(8)
    expect(p.left + p.width).toBeLessThanOrEqual(382)
    expect(p.width).toBeGreaterThanOrEqual(288)
    expect(p.top + p.maxHeight).toBeLessThanOrEqual(844 - 8)
  })
})
