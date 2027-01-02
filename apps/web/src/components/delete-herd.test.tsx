import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DeleteHerd, DeletedHerdNotice } from './delete-herd'

const render = (initialTyped: string) =>
  renderToStaticMarkup(
    createElement(DeleteHerd, { name: 'Mountain Bikers', onDelete: async () => {}, initialTyped }),
  )
const submit = (html: string) => /<button[^>]*data-testid="delete-herd-submit"[^>]*>/.exec(html)![0]

describe('DeleteHerd', () => {
  it('keeps Delete community disabled until the exact name is typed', () => {
    expect(submit(render(''))).toContain('disabled=""')
    expect(submit(render('mountain bikers'))).toContain('disabled=""')
    expect(submit(render('Mountain'))).toContain('disabled=""')
    expect(submit(render('Mountain Bikers'))).not.toContain('disabled=""')
    expect(submit(render(' Mountain Bikers '))).not.toContain('disabled=""')
  })
  it('says precisely what happens', () => {
    const html = render('')
    expect(html).toContain('Delete Mountain Bikers?')
    expect(html).toContain('Everyone is removed from the community and told it was deleted.')
    expect(html).toContain('its invite links stop working')
    expect(html).toContain('can’t be erased instantly')
    expect(html).toContain('within 30 days')
    expect(html).toContain('href="mailto:support@heardme.app"')
  })
  it('tells members who deleted it and where to ask', () => {
    const html = renderToStaticMarkup(
      createElement(DeletedHerdNotice, { name: 'Mountain Bikers', by: 'Brad' }),
    )
    expect(html).toContain('Mountain Bikers was deleted by Brad.')
    expect(html).toContain('href="mailto:support@heardme.app"')
  })
})
