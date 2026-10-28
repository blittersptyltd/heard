import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { INTRODUCTION_KEY_MISSING, IntroductionStatus } from '@/components/profile-about'

const render = (failed: false | 'key' | 'error') =>
  renderToStaticMarkup(createElement(IntroductionStatus, { failed, onRetry: () => undefined }))

describe('IntroductionStatus', () => {
  it('explains a missing key honestly and offers no retry that cannot succeed', () => {
    const html = render('key')
    expect(INTRODUCTION_KEY_MISSING).toBe(
      "This introduction is encrypted and this device doesn't have the key yet.",
    )
    expect(html).toContain('data-testid="introduction-key-missing"')
    expect(html).toContain('This introduction is encrypted and this device doesn&#x27;t have')
    expect(html).not.toContain('Retry introduction')
    expect(html).not.toContain('<button')
  })
  it('offers a retry for other failures and shows nothing when loaded', () => {
    expect(render('error')).toContain('Retry introduction')
    expect(render(false)).toBe('')
  })
})
