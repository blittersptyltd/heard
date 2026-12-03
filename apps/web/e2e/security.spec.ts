import { mockSignedInAgent } from './fixtures/signed-in-agent'
import { expect, test } from '@playwright/test'

test('assisted recovery link still requires the emailed code and a matching new password', async ({
  page,
}) => {
  const challengeId = '00000000-0000-4000-8000-000000000123'
  await page.route('**/api/auth', async (route) => {
    const data = route.request().postDataJSON()
    if (data.action === 'reset.verify') {
      expect(data).toEqual({ action: 'reset.verify', challengeId, code: '12345678' })
      return route.fulfill({ json: { challengeId: 'verified-email', code: 'proof', methods: [] } })
    }
    expect(data).toEqual({
      action: 'reset.finish',
      challengeId: 'verified-email',
      code: 'proof',
      newPassword: 'a new long password',
    })
    return route.fulfill({ json: { message: 'Password changed.' } })
  })
  await page.goto(`/reset-password?challenge=${challengeId}`)
  await expect(page.getByLabel('Email code', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Username', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('New password', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  await page.getByLabel('Email code', { exact: true }).fill('12345678')
  await page.getByRole('button', { name: 'Verify email code' }).click()
  await expect(page.getByLabel('Verification method')).toHaveCount(0)
  await page.getByLabel('New password', { exact: true }).fill('a new long password')
  await page.getByLabel('Confirm new password', { exact: true }).fill('different password')
  await page.getByRole('button', { name: 'Change password' }).click()
  await expect(page.getByTestId('form-error')).toHaveText('The passwords do not match.')
  await page.getByLabel('Confirm new password', { exact: true }).fill('a new long password')
  await page.getByRole('button', { name: 'Change password' }).click()
  await expect(
    page.getByRole('heading', { name: 'Password successfully reset', exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('You can now log in with your new password.')
  await expect(
    page.getByText('Choose a new password to finish recovering your account.'),
  ).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Log in', exact: true })).toHaveAttribute(
    'href',
    '/login',
  )
})

// UI contract tests use deterministic delivery responses; provider and proof
// enforcement are tested separately in the server and PostgreSQL suites.
test('password recovery carries the verified email continuation into SMS verification', async ({
  page,
}) => {
  await page.route('**/api/auth', async (route) => {
    const data = route.request().postDataJSON()
    if (data.action === 'reset.start') {
      expect(data.email).toBe('alice@example.com')
      return route.fulfill({
        json: {
          challengeId: 'email-challenge',
          message: 'If these details match, a code has been sent.',
        },
      })
    }
    if (data.action === 'reset.verify') {
      expect(data.code).toBe('12345678')
      return route.fulfill({
        json: { challengeId: 'verified-email', code: 'email-proof', methods: ['sms'] },
      })
    }
    if (data.action === 'reset.sms') {
      expect(data).toEqual({
        action: 'reset.sms',
        challengeId: 'verified-email',
        code: 'email-proof',
      })
      return route.fulfill({
        json: {
          challengeId: 'continuation',
          code: 'hidden-proof',
          smsChallengeId: 'sms-challenge',
        },
      })
    }
    expect(data).toMatchObject({
      action: 'reset.finish',
      challengeId: 'continuation',
      code: 'hidden-proof',
      factor: { type: 'sms', challengeId: 'sms-challenge', code: '87654321' },
    })
    return route.fulfill({ json: { message: 'Password changed.' } })
  })
  await page.goto('/reset-password')
  await page.getByLabel('Username', { exact: true }).fill('alice')
  await page.getByLabel('Recovery email', { exact: true }).fill('alice@example.com')
  await page.getByRole('button', { name: 'Send email code' }).click()
  await expect(page.getByLabel('New password', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  await page.getByLabel('Email code', { exact: true }).fill('12345678')
  await page.getByRole('button', { name: 'Verify email code' }).click()
  await page.getByLabel('New password', { exact: true }).fill('a new long password')
  await page.getByLabel('Confirm new password', { exact: true }).fill('a new long password')
  await expect(page.getByLabel('Verification method')).toHaveValue('sms')
  await expect(page.getByRole('option')).toHaveText(['Text message'])
  await page.getByRole('button', { name: 'Send SMS code' }).click()
  await expect(
    page.getByText('Email verified. Enter the SMS code and choose a new password.'),
  ).toBeVisible()
  await page.getByLabel('Verification code', { exact: true }).fill('87654321')
  await page.getByRole('button', { name: 'Change password' }).click()
  await expect(
    page.getByRole('heading', { name: 'Password successfully reset', exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('You can now log in with your new password.')
  await expect(
    page.getByText('Choose a new password to finish recovering your account.'),
  ).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Log in', exact: true })).toHaveAttribute(
    'href',
    '/login',
  )
})

test('login prompts for a second factor and keeps the user signed out on rejection', async ({
  page,
}) => {
  await page.route('**/api/auth', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true } })
    const data = route.request().postDataJSON()
    expect(data.username).toBe('alice@example.com')
    if (!data.factor)
      return route.fulfill({
        status: 401,
        json: { error: 'Enter your second-factor code.', methods: ['totp', 'backup'] },
      })
    expect(data.factor).toEqual({ type: 'totp', code: '123456' })
    return route.fulfill({
      status: 400,
      json: { error: 'The code is incorrect, expired, or already used.' },
    })
  })
  await page.goto('/login')
  await page.getByLabel('Username or email', { exact: true }).fill(' Alice@Example.com ')
  await page.getByLabel('Password', { exact: true }).fill('password')
  await page.getByRole('button', { name: 'Log in', exact: true }).click()
  await expect(page.getByLabel('Verification method')).toBeVisible()
  await page.getByLabel('Verification code', { exact: true }).fill('123456')
  await page.getByRole('button', { name: 'Log in', exact: true }).click()
  await expect(page.getByTestId('form-error')).toHaveText(
    'The code is incorrect, expired, or already used.',
  )
  await expect(page).toHaveURL(/\/login$/)
})

test('reset discovers authenticator methods only after valid email proof and clears them on restart', async ({
  page,
}) => {
  const challengeId = '00000000-0000-4000-8000-000000000124'
  await page.route('**/api/auth', async (route) => {
    const data = route.request().postDataJSON()
    if (data.action === 'reset.verify') {
      if (data.code !== '12345678')
        return route.fulfill({ status: 400, json: { error: 'The code is incorrect or expired.' } })
      return route.fulfill({
        json: { challengeId: 'verified-email', code: 'proof', methods: ['totp', 'backup'] },
      })
    }
    expect(data).toMatchObject({
      action: 'reset.finish',
      challengeId: 'verified-email',
      code: 'proof',
      factor: { type: 'totp', code: '123456' },
    })
    return route.fulfill({ status: 400, json: { error: 'The verification code is incorrect.' } })
  })
  await page.goto(`/reset-password?challenge=${challengeId}`)
  await page.getByLabel('Email code', { exact: true }).fill('wrong')
  await page.getByRole('button', { name: 'Verify email code' }).click()
  await expect(page.getByTestId('form-error')).toHaveText('The code is incorrect or expired.')
  await expect(page.getByLabel('Verification method')).toHaveCount(0)
  await expect(page.getByLabel('New password', { exact: true })).toHaveCount(0)
  await page.getByLabel('Email code', { exact: true }).fill('12345678')
  await page.getByRole('button', { name: 'Verify email code' }).click()
  await expect(page.getByLabel('Email code', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Verification method')).toHaveValue('totp')
  await expect(page.getByRole('option')).toHaveText(['Authenticator app', 'Backup code'])
  await page.getByLabel('New password', { exact: true }).fill('a new long password')
  await page.getByLabel('Confirm new password', { exact: true }).fill('a new long password')
  await page.getByLabel('Verification code', { exact: true }).fill('123456')
  await page.getByRole('button', { name: 'Change password' }).click()
  await expect(page.getByTestId('form-error')).toHaveText('The verification code is incorrect.')
  await page.getByRole('button', { name: 'Start again' }).click()
  await expect(page.getByLabel('Username', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Verification method')).toHaveCount(0)
  await expect(page.getByTestId('form-error')).toHaveCount(0)
})

test('SMS enrollment stays in one panel through verification and one-time backup codes', async ({
  page,
}) => {
  await mockSignedInAgent(page)
  const codes = ['fixture-backup-code', 'fixture-second-code', 'fixture-third-code']
  await page.addInitScript(() => {
    let clipboard = ''
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          clipboard = text
        },
        readText: async () => clipboard,
      },
    })
  })
  let enabled = false
  let confirmedUntil = 0
  await page.route('**/api/security', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: {
          smsEnabled: enabled,
          confirmedUntil,
          phone: enabled ? '+15550100123' : null,
          totpEnabled: false,
          email: 'alice@example.org',
          backupCodesRemaining: enabled ? 10 : 0,
        },
      })
    const body = route.request().postDataJSON()
    if (body.action === 'settings.confirm') {
      expect(body).toEqual(
        enabled
          ? {
              action: 'settings.confirm',
              factor: { type: 'sms', challengeId: 'current-number', code: '22222222' },
            }
          : { action: 'settings.confirm', password: 'fixture-password' },
      )
      confirmedUntil = Date.now() + 300_000
      return route.fulfill({ json: { confirmedUntil } })
    }
    if (body.action === 'phone.start') {
      expect(body).toEqual({
        action: 'phone.start',
        phone: '+15550100123',
      })
      return route.fulfill({ json: { challengeId: 'enroll' } })
    }
    if (body.action === 'step.sms') {
      expect(body).toEqual({ action: 'step.sms' })
      return route.fulfill({ json: { challengeId: 'current-number' } })
    }
    if (body.action === 'backup.regenerate') {
      expect(body).toEqual({ action: 'backup.regenerate' })
      return route.fulfill({
        json: {
          backupCodes: ['fixture-replacement-code'],
          message: 'Previous backup codes no longer work.',
        },
      })
    }
    expect(body.action).toBe('phone.verify')
    if (body.code !== '12345678')
      return route.fulfill({ status: 400, json: { error: 'Incorrect code.' } })
    expect(body).toEqual({ action: 'phone.verify', code: '12345678', challengeId: 'enroll' })
    enabled = true
    confirmedUntil = 0 // The next settings visit requires a fresh confirmation.
    return route.fulfill({
      json: { backupCodes: codes, message: 'Two-step verification enabled.' },
    })
  })
  await page.goto('/security')
  const panel = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Two-step verification', exact: true }) })
    .last()
  await panel.getByRole('button', { name: 'Set up SMS' }).click()
  await panel.getByLabel('Current password').fill('fixture-password')
  await panel.getByRole('button', { name: 'Confirm and continue' }).click()
  await panel.getByLabel('Mobile number').fill('+15550100123')
  await panel.getByRole('button', { name: 'Send code to mobile number' }).click()
  await panel.getByLabel('SMS code').fill('00000000')
  await panel.getByRole('button', { name: 'Verify mobile number' }).click()
  await expect(panel.getByRole('alert')).toHaveText('Incorrect code.')
  await panel.getByLabel('SMS code').fill('12345678')
  await panel.getByRole('button', { name: 'Verify mobile number' }).click()
  await expect(panel.getByRole('heading', { name: 'Backup codes', exact: true })).toBeFocused()
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({
      colorScheme: width === 390 || width === 1440 ? 'dark' : 'light',
      reducedMotion: 'reduce',
    })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    if (width === 390 || width === 1440) {
      await panel.getByRole('button', { name: /^(Copy all codes|Copied)$/ }).click()
      await expect(panel.getByRole('button', { name: 'Copied', exact: true })).toBeVisible()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(codes.join('\n'))
    }
    await page.screenshot({ path: `/tmp/heard-sms-flow-${width}.png`, scale: 'css' })
  }
  await panel.getByRole('button', { name: 'Done' }).click()
  await expect(panel.getByRole('button', { name: 'Change mobile number' })).toBeFocused()
  await expect(page.getByText('fixture-backup-code')).toHaveCount(0)
  await page.getByRole('button', { name: 'Generate replacement codes' }).click()
  await expect(page.getByLabel('Current password')).toHaveCount(0)
  await page.getByRole('button', { name: 'Send SMS code' }).click()
  await expect(page.getByText(/Code sent. Delivery is unconfirmed/)).toBeVisible()
  await page.getByLabel('Verification code', { exact: true }).fill('22222222')
  await page.getByRole('button', { name: 'Confirm and continue' }).click()
  await page.getByRole('button', { name: 'Replace backup codes' }).click()
  await expect(panel.getByRole('heading', { name: 'Backup codes', exact: true })).toBeFocused()
  await expect(panel.getByText(/They replace your previous set/)).toBeVisible()
  await expect(page.getByText('fixture-replacement-code')).toBeVisible()
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await panel.getByRole('button', { name: 'Copy all codes' }).click()
  const manual = panel.getByRole('textbox', { name: 'Copy the selected codes manually.' })
  await expect(manual).toBeFocused()
  expect(
    await manual.evaluate((el: HTMLTextAreaElement) =>
      el.value.slice(el.selectionStart, el.selectionEnd),
    ),
  ).toBe('fixture-replacement-code')
  await page.getByRole('button', { name: 'Done' }).click()
  await panel.getByRole('button', { name: 'Change mobile number' }).click()
  await expect(panel.getByLabel('Mobile number')).toBeVisible()
  await expect(panel.getByLabel('Current password')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Cancel' }).click()
  await expect(panel.getByRole('button', { name: 'Change mobile number' })).toBeFocused()
  const group = page
    .locator('section')
    .filter({
      has: page.getByRole('heading', { name: 'Two-step verification', exact: true }),
    })
    .last()
  await expect(group.getByRole('heading')).toHaveText([
    'Two-step verification',
    'SMS verification',
    'Email verification',
    'Authenticator app',
    'Backup codes',
  ])
  await expect(group.getByRole('heading', { name: 'Recovery email' })).toHaveCount(0)
  const disable = group.getByRole('button', { name: 'Turn off two-step verification' })
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(disable).toBeVisible()
    const emailButton = page.getByRole('button', { name: 'Change recovery email' })
    const right = await emailButton.evaluate((el) => el.getBoundingClientRect().right)
    const rowRight = await emailButton.evaluate(
      (el) => el.closest('.settings-section-body')!.getBoundingClientRect().right,
    )
    expect(Math.abs(right - rowRight)).toBeLessThan(1)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    if (width === 390 || width === 1440)
      await page.screenshot({ path: `/tmp/heard-grouped-mfa-${width}.png`, scale: 'css' })
  }
  await disable.click()
  await expect(group.getByText(/revokes all backup codes/)).toBeVisible()
  await expect(group.getByRole('button', { name: 'Confirm and turn off' })).toBeEnabled()
  await group.getByRole('button', { name: 'Cancel' }).click()
  await expect(disable).toBeFocused()
  await expect(page.getByRole('heading', { name: 'Recovery email' })).toBeVisible()
})

test('SMS send arrow rotates until the provider confirms delivery while the code stays editable', async ({
  page,
}) => {
  let accept!: () => void, deliver!: () => void
  const accepted = new Promise<void>((resolve) => {
    accept = resolve
  })
  const delivered = new Promise<void>((resolve) => {
    deliver = resolve
  })
  let polls = 0
  await page.route('**/api/auth', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true } })
    const body = route.request().postDataJSON()
    if (body.action === 'login.sms') {
      await accepted
      return route.fulfill({ json: { challengeId: 'sms-test', deliveryReceipt: 'receipt-test' } })
    }
    if (body.action === 'sms.delivery') {
      expect(body).toEqual({ action: 'sms.delivery', receipt: 'receipt-test' })
      if (++polls === 1) return route.fulfill({ json: { status: 'pending' } })
      await delivered
      return route.fulfill({ json: { status: 'delivered' } })
    }
    return route.fulfill({
      status: 401,
      json: { error: 'Enter your verification code.', methods: ['sms', 'backup'] },
    })
  })
  await page.goto('/login')
  await page.getByLabel('Username or email').fill('alice')
  await page.getByLabel('Password', { exact: true }).fill('fixture-password')
  await page.getByRole('button', { name: 'Log in' }).click()
  const method = page.getByRole('combobox', { name: 'Verification method' })
  const sendButton = page.getByRole('button', { name: 'Send SMS code' })
  await expect(page.getByTestId('form-error')).toHaveCount(0)
  await expect(page.getByLabel('Verification code')).toHaveCount(0)
  await method.selectOption('backup')
  await expect(page.getByLabel('Backup code', { exact: true })).toBeVisible()
  await method.selectOption('sms')
  await expect(page.getByLabel('Verification code')).toHaveCount(0)
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const selectBox = (await method.boundingBox())!
    const buttonBox = (await sendButton.boundingBox())!
    expect(buttonBox.x).toBeGreaterThan(selectBox.x + selectBox.width)
    expect(
      Math.abs(selectBox.y + selectBox.height / 2 - buttonBox.y - buttonBox.height / 2),
    ).toBeLessThan(2)
    expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(width)
    if (width === 390 || width === 1440)
      await page.screenshot({ path: `/tmp/heard-factor-row-${width}.png`, scale: 'css' })
  }
  await sendButton.click()
  await expect(page.getByLabel('Verification code')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sending SMS code' })).toHaveAttribute(
    'aria-busy',
    'true',
  )
  accept()
  const pending = page.getByRole('button', { name: 'Waiting for delivery confirmation' })
  await expect(pending).toHaveAttribute('aria-busy', 'true')
  await page.getByLabel('Verification code').fill('12345678')
  await expect(page.getByRole('button', { name: 'Log in' })).toBeEnabled()
  await expect.poll(() => polls).toBe(1)
  await expect(pending).toBeVisible()
  await page.screenshot({ path: '/tmp/heard-sms-dlr-pending.png', scale: 'css' })
  deliver()
  await expect(page.getByRole('status')).toContainText('SMS delivery confirmed', { timeout: 15000 })
  await expect(page.getByRole('button', { name: 'Send another code' })).toHaveAttribute(
    'aria-busy',
    'false',
  )
  await expect(page.getByLabel('Verification code')).toHaveValue('12345678')
})

test('replacement explains the selected proof and retries an incorrect saved backup code', async ({
  page,
}) => {
  await mockSignedInAgent(page)
  await page.route('**/api/security', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: {
          smsEnabled: true,
          phone: '+15550100123',
          email: null,
          totpEnabled: false,
          backupCodesRemaining: 10,
        },
      })
    const body = route.request().postDataJSON()
    if (body.action === 'backup.regenerate') {
      expect(body).toEqual({ action: 'backup.regenerate' })
      return route.fulfill({
        json: {
          backupCodes: ['fixture-new-code'],
          message: 'Previous backup codes no longer work.',
        },
      })
    }
    expect(body.action).toBe('settings.confirm')
    expect(body.password).toBeUndefined()
    expect(body.factor.type).toBe('backup')
    if (body.factor.code !== 'fixture-saved-code')
      return route.fulfill({
        status: 400,
        json: {
          error: 'The code is incorrect, expired, or already used. Request a new code if needed.',
        },
      })
    return route.fulfill({
      json: { confirmedUntil: Date.now() + 300_000 },
    })
  })
  await page.goto('/security')
  await page.getByRole('button', { name: 'Generate replacement codes' }).click()
  const replace = page.getByRole('button', { name: 'Replace backup codes' })
  const confirm = page.getByRole('button', { name: 'Confirm and continue' })
  await expect(page.getByLabel('Verification method')).toHaveValue('sms')
  await page.getByLabel('Verification method').selectOption('backup')
  await expect(confirm).toBeDisabled()
  const field = page.getByLabel('Backup code', { exact: true })
  await field.fill('wrong')
  await confirm.click()
  await expect(page.getByTestId('form-error')).toContainText('incorrect')
  await field.fill('fixture-saved-code')
  await confirm.click()
  await replace.click()
  await expect(page.getByText('fixture-new-code')).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('fixture-new-code')).toHaveCount(0)
})

test('recent sign-in opens the settings directly and a server expiry asks once without losing the new number', async ({
  page,
}) => {
  await mockSignedInAgent(page)
  await page.route('**/api/security', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: {
          confirmedUntil: Date.now() + 300_000,
          usualMethod: 'totp',
          smsEnabled: true,
          totpEnabled: true,
          backupCodesRemaining: 10,
          email: null,
          phone: '+15550100123',
        },
      })
    const body = route.request().postDataJSON()
    if (body.action === 'phone.start')
      return route.fulfill({ status: 428, json: { error: 'Confirm your identity to continue.' } })
    expect(body).toEqual({ action: 'settings.confirm', factor: { type: 'totp', code: '123456' } })
    return route.fulfill({ json: { confirmedUntil: Date.now() + 300_000 } })
  })
  await page.goto('/security')
  for (const [open, action] of [
    ['Replace authenticator', 'Connect authenticator'],
    ['Generate replacement codes', 'Replace backup codes'],
  ]) {
    await page.getByRole('button', { name: open! }).click()
    await expect(page.getByRole('button', { name: action! })).toBeEnabled()
    await expect(page.getByLabel('Current password')).toHaveCount(0)
    await page.getByRole('button', { name: 'Cancel' }).click()
  }
  await page.getByRole('button', { name: 'Change mobile number' }).click()
  await page.getByLabel('Mobile number').fill('+15550100456')
  await page.getByRole('button', { name: 'Send code to mobile number' }).click()
  await expect(page.getByLabel('Verification method')).toHaveValue('totp')
  await expect(page.getByLabel('Current password')).toHaveCount(0)
  await page.getByLabel('Verification code').fill('123456')
  await page.getByRole('button', { name: 'Confirm and continue' }).click()
  await expect(page.getByLabel('Mobile number')).toHaveValue('+15550100456')
  await expect(page.getByRole('button', { name: 'Send code to mobile number' })).toBeEnabled()
})

test('a member can request an email sign-in code and submit it with the password', async ({
  page,
}) => {
  await page.route('**/api/auth', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true } })
    const body = route.request().postDataJSON()
    if (body.action === 'login.email') return route.fulfill({ json: { challengeId: 'email-test' } })
    if (body.factor) {
      expect(body.factor).toEqual({ type: 'email', code: '12345678', challengeId: 'email-test' })
      return route.fulfill({ status: 400, json: { error: 'Fixture verification complete.' } })
    }
    return route.fulfill({
      status: 401,
      json: { error: 'Verification required.', methods: ['email', 'backup'] },
    })
  })
  await page.goto('/login')
  await page.getByLabel('Username or email').fill('alice')
  await page.getByLabel('Password', { exact: true }).fill('fixture-password')
  await page.getByRole('button', { name: 'Log in' }).click()
  const send = page.getByRole('button', { name: 'Send email code' })
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(send).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
  }
  await expect(page.getByLabel('Verification code')).toHaveCount(0)
  await send.click()
  await expect(page.getByRole('status')).toContainText('Check your inbox')
  await page.getByLabel('Verification code').fill('12345678')
  await page.screenshot({ path: '/tmp/heard-member-email-login.png', scale: 'css' })
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByTestId('form-error')).toHaveText('Fixture verification complete.')
})

test('email setup verifies the destination and shows backup codes on first enrollment', async ({
  page,
}) => {
  await mockSignedInAgent(page)
  let enrolled = false
  await page.route('**/api/security', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: {
          email: 'alice@example.org',
          emailEnabled: enrolled,
          smsEnabled: false,
          totpEnabled: false,
          phone: null,
          backupCodesRemaining: enrolled ? 1 : 0,
        },
      })
    const body = route.request().postDataJSON()
    if (body.action === 'settings.confirm') {
      expect(body.password).toBe('fixture-password')
      return route.fulfill({ json: { confirmedUntil: Date.now() + 300000 } })
    }
    if (body.action === 'emailFactor.start')
      return route.fulfill({ json: { challengeId: 'enroll-email' } })
    expect(body).toEqual({
      action: 'emailFactor.verify',
      challengeId: 'enroll-email',
      code: '12345678',
    })
    enrolled = true
    return route.fulfill({ json: { backupCodes: ['fixture-recovery-code'] } })
  })
  await page.goto('/security')
  await page.getByRole('button', { name: 'Set up email codes' }).click()
  await page.getByLabel('Current password').fill('fixture-password')
  await page.getByRole('button', { name: 'Confirm and continue' }).click()
  await page.getByRole('button', { name: 'Send email code' }).click()
  await expect(page.getByText('Sent to alice@example.org.')).toBeVisible()
  await page.getByLabel('Email code', { exact: true }).fill('12345678')
  await page.getByRole('button', { name: 'Verify code' }).click()
  await expect(page.getByText('fixture-recovery-code')).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('Enabled · alice@example.org')).toBeVisible()
})
