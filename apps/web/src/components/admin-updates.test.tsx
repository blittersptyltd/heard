import { renderToStaticMarkup } from 'react-dom/server'
import { load } from 'cheerio'
import { describe, expect, it } from 'vitest'
import { UpdateCard, type UpdateState } from './admin-updates'

const at = '2026-01-01T00:00:00Z'
const installed = '0.1.0'
const update = { action: 'update', version: '0.1.1', at } as const
function render(
  phase: NonNullable<UpdateState['report']>['phase'],
  request: UpdateState['request'],
  error = '',
  age = 65000,
) {
  const data: UpdateState = {
    now: Date.parse(at) + age,
    installed,
    heartbeat: at,
    request,
    report: { phase, installed, channel: 'preview', checked: at, offer: null },
  }
  return load(
    renderToStaticMarkup(
      <UpdateCard data={data} busy={false} error={error} onRequest={() => {}} />,
    ),
  )
}

describe('admin update progress', () => {
  it('shows the elapsed check time separately from screen reader announcements', () => {
    const $ = render('verified', { action: 'check', at })
    expect($('[role="status"]').text()).toBe('Checking for updates')
    expect($('[role="timer"]').text()).toBe('1:05 elapsed')
    expect($('ol, button')).toHaveLength(0)
    expect($('section').text()).not.toMatch(/Last checked|installed and verified/)
  })

  it.each([
    ['idle', 'Queue'],
    ['building', 'Prepare'],
    ['switching', 'Verify'],
  ] as const)('shows only the reported step during %s', (phase, label) => {
    const $ = render(phase, update)
    expect($('[aria-current="step"]').text()).toBe(label)
    expect($('[role="status"]').text()).toContain(update.version)
    expect($('button')).toHaveLength(0)
    expect($('.spinner')).toHaveLength(1)
  })

  it('distinguishes a long build from a fresh report without offering another approval', () => {
    const $ = render('building', update, '', 180000)
    expect($('[role="status"]').text()).toContain('Waiting for a progress report')
    expect($('section').text()).toContain('Last server report at')
    expect($('[role="timer"]').text()).toBe('3:00 elapsed')
    expect($('button')).toHaveLength(0)
  })

  it('stops animating when verification completes', () => {
    const $ = render('verified', null)
    expect($('[role="status"]').text()).toBe('Update installed and verified.')
    expect($('.spinner, ol, [role="timer"]')).toHaveLength(0)
    expect($('button').text()).toBe('Check for updates')
  })

  it('shows the connection problem instead of stale progress', () => {
    const $ = render('building', update, 'Retrying…')
    expect($('[role="alert"]').text()).toBe('Retrying…')
    expect($('.spinner, ol, [role="timer"]')).toHaveLength(0)
    expect($('button').text()).toBe('Refresh')
  })
})
