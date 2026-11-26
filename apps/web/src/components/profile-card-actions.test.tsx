import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProfileCardActions, type ProfileCardActionsProps } from '@/components/profile-card-actions'

const noop = () => undefined
const render = (overrides: Partial<ProfileCardActionsProps> = {}) => {
  const html = renderToStaticMarkup(
    createElement(ProfileCardActions, {
      relation: 'connected',
      blocked: false,
      blockedBy: false,
      following: true,
      publicExists: true,
      busy: false,
      ready: true,
      onConnect: noop,
      onMessage: noop,
      onDisconnect: noop,
      onFollow: noop,
      onUnfollow: noop,
      onBlock: noop,
      onUnblock: noop,
      onReport: noop,
      ...overrides,
    }),
  )
  const parse = (markup: string) =>
    [...markup.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map(([, attrs = '', text = '']) => ({
      text,
      className: /class="([^"]*)"/.exec(attrs)?.[1] ?? '',
      disabled: /\sdisabled=""/.test(attrs),
    }))
  const all = parse(html)
  const quietStart = html.indexOf('data-testid="profile-quiet-actions"')
  const quiet = quietStart < 0 ? [] : parse(html.slice(quietStart)).map((b) => b.text)
  const buttons = all.map((b) => b.text)
  const button = (name: string) => all.find((b) => b.text === name)
  return { buttons, button, quiet }
}

describe('ProfileCardActions', () => {
  it('keeps Message as the only prominent action and puts Disconnect and Unfollow with Block and Report', () => {
    const { buttons, button, quiet } = render()
    expect(buttons).toEqual(['Message', 'Disconnect', 'Unfollow', 'Block', 'Report'])
    expect(quiet).toEqual(['Disconnect', 'Unfollow', 'Block', 'Report'])
    expect(button('Message')!.className).toContain('h-12')
    for (const name of ['Disconnect', 'Unfollow', 'Block', 'Report']) {
      const cls = button(name)!.className
      expect(cls).not.toContain('h-12')
      expect(cls).not.toContain('border')
      expect(cls).toContain('underline')
      expect(cls).toContain('min-h-11')
    }
    expect(button('Block')!.className).toContain('text-red-600')
    expect(button('Disconnect')!.className).not.toContain('text-red-600')
  })
  it('disables Disconnect while busy', () => {
    expect(render({ busy: true }).button('Disconnect')!.disabled).toBe(true)
  })
  it('keeps Connect and Follow prominent when not connected', () => {
    const { buttons, button, quiet } = render({ relation: 'none', following: false })
    expect(buttons).toEqual(['Connect', 'Follow public posts', 'Block', 'Report'])
    expect(quiet).toEqual(['Block', 'Report'])
    expect(button('Connect')!.className).toContain('h-12')
    expect(button('Follow public posts')!.className).toContain('h-12')
    expect(button('Follow public posts')!.className).toContain('border')
  })
  it('keeps Follow large but Unfollow quiet when connected and not following', () => {
    const { buttons, button, quiet } = render({ following: false })
    expect(buttons).toEqual(['Message', 'Follow public posts', 'Disconnect', 'Block', 'Report'])
    expect(quiet).toEqual(['Disconnect', 'Block', 'Report'])
    expect(button('Follow public posts')!.className).toContain('h-12')
  })
  it('shows Unfollow quietly for a pending request', () => {
    const { buttons, button, quiet } = render({ relation: 'requested' })
    expect(buttons).toEqual([
      'Connection requested',
      'Cancel request',
      'Unfollow',
      'Block',
      'Report',
    ])
    expect(button('Connection requested')!.disabled).toBe(true)
    expect(quiet).toEqual(['Cancel request', 'Unfollow', 'Block', 'Report'])
  })
  it('offers Unblock, and Unfollow quietly, once blocked', () => {
    expect(render({ blocked: true }).buttons).toEqual(['Unblock', 'Unfollow'])
    expect(render({ blocked: true }).quiet).toEqual(['Unfollow'])
    expect(render({ blocked: true, following: false, publicExists: false }).buttons).toEqual([
      'Unblock',
    ])
  })
  it('leaves only Block and Report when they blocked you', () => {
    expect(render({ blockedBy: true }).buttons).toEqual(['Block', 'Report'])
  })
  it('shows no person actions on your own profile', () => {
    expect(render({ relation: 'self' }).buttons).toEqual([])
  })
})
