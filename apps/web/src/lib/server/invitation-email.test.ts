import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { invitationEmail } from './invitation-email'

describe('Heard invitation email', () => {
  it('provides branded HTML and plain text with the same signup link', () => {
    const url = new URL('https://heardme.app/signup?invite=preview-token')
    const email = invitationEmail(url)
    expect(email.text).toContain(url.toString())
    expect(email.html).toContain(`href="${url}"`)
    expect(email.html).toContain('https://heardme.app/icon-192.png')
    expect(email.html).toContain('mailto:support@heardme.app')
    expect(email.text).toContain('seven days')
    writeFileSync('/tmp/heard-invitation-preview.html', email.html)
  })
  it('escapes link attributes', () => {
    const email = invitationEmail(new URL('https://heardme.app/signup?invite=test&extra=test'))
    expect(email.html).toContain('invite=test&amp;extra=test')
    expect(email.html).not.toContain('invite=test&extra=test')
  })
})
