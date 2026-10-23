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
