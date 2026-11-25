import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { load } from 'cheerio'
import { describe, expect, it } from 'vitest'
import { ConnectionProgressStatus } from './connection-progress'

function render(status: 'requested' | 'connecting', failed = false, needsConfirmation = false) {
  return load(
    renderToStaticMarkup(
      <ConnectionProgressStatus
        progress={{ status, failed, needsConfirmation }}
        onRetry={() => {}}
      />,
    ),
  )
}
describe('connection progress', () => {
  it.each(['requested', 'connecting'] as const)(
    'does not ask for another action during normal %s setup',
    (status) => {
      const $ = render(status)
      expect($('button')).toHaveLength(0)
      expect($('[role="status"]').text()).toContain(
        status === 'requested' ? 'Waiting for them' : 'automatically',
      )
    },
  )
  it('offers recovery only after a failure', () => {
    const $ = render('connecting', true)
    expect($('button').text()).toBe('Retry now')
    expect($('[role="status"]').text()).toContain('retry automatically')
  })
  it('explains why a legacy connection needs confirmation', () => {
    const $ = render('connecting', false, true)
    expect($('button').text()).toBe('Finish connection')
    expect($('[role="status"]').text()).toContain('older connection')
  })
})
