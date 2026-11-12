import { test, expect } from '@playwright/test'
for (const width of [390, 820, 1180, 1440]) {
  test(`crop controls at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/iframe.html?id=heard-liven-profile-preview--ready&viewMode=story')
    await expect(page.getByRole('slider', { name: 'Zoom', exact: true })).toBeHidden()
    await page.getByRole('button', { name: 'Adjust avatar' }).click()
    const zoom = page.getByRole('slider', { name: 'Zoom', exact: true })
    await expect(zoom).toBeEnabled()
    await zoom.focus()
    await page.keyboard.press('ArrowRight')
    await expect(zoom).toHaveValue('1.01')
    await page.getByRole('button', { name: 'Reset crop' }).click()
    await expect(zoom).toHaveValue('1')
    const preview = page.getByRole('img', { name: 'Circular avatar crop preview' })
    const box = await preview.boundingBox()
    if (!box) throw new Error('Missing preview')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 30)
    await page.mouse.up()
    expect(
      Number(await page.getByRole('slider', { name: 'Vertical position' }).inputValue()),
    ).toBeGreaterThan(0.5)
    await expect(page.getByRole('button', { name: 'Use this profile' })).toBeEnabled()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-liven-preview-${width}.png`, fullPage: true })
  })
}
test('preview-only and failed states do not permit applying', async ({ page }) => {
  await page.goto('/iframe.html?id=heard-liven-profile-preview--preview-only&viewMode=story')
  await expect(page.getByText('Preview only. Your Heard profile has not changed.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use this profile' })).toHaveCount(0)
  await page.goto('/iframe.html?id=heard-liven-profile-preview--failed&viewMode=story')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use this profile' })).toBeDisabled()
})

const choiceStory =
  '/iframe.html?id=heard-liven-profile-preview--personal-profile-choices&viewMode=story'

test('managed agents copy a targeted setup prompt with one account-bound setup request', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          Object.assign(window, { copiedLivenPrompt: text })
        },
      },
    })
  })
  let posts = 0
  await page.route('**/api/liven/profile-link*', async (route) => {
    if (route.request().method() === 'POST') {
      posts += 1
      await route.fulfill({
        json: {
          setupResource: 'https://livenme.app/mcp/setup/00000000-0000-4000-8000-000000000001',
        },
      })
    } else await route.fulfill({ json: { enabled: true, active: null } })
  })
  for (const width of [390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(
      `/iframe.html?id=heard-liven-profile-preview--managed-profile-choice&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
    )
    await expect(page.getByRole('button', { name: 'Create Liven character' })).toHaveCount(0)
    const copy = page.getByRole('button', { name: 'Copy setup prompt' })
    await copy.click()
    await expect(page.getByRole('status')).toHaveText('Setup prompt copied.')
    const prompt = await page.evaluate(
      () => (window as Window & { copiedLivenPrompt?: string }).copiedLivenPrompt,
    )
    expect(prompt).toContain('https://livenme.app/mcp')
    expect(prompt).toContain('"name":"Elon"')
    expect(prompt).toContain('@ai.elon_management:heard.test')
    expect(prompt).toContain('@alex:heard.test')
    expect(prompt).toContain('One consent')
    expect(prompt).toContain('do not create a duplicate')
    expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-agent-liven-setup-${width}.png` })
  }
  expect(posts).toBe(4)
})

test('agent setup offers manual copying and explains denied linking access', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'heard.session',
      JSON.stringify({ userId: '@alex:heard.test', accessToken: 'fixture-only' }),
    )
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw new Error('blocked')
        },
      },
    })
  })
  await page.route('**/api/liven/profile-link*', async (route) => {
    await route.fulfill(
      route.request().method() === 'POST'
        ? { status: 403, json: { error: 'liven_access_denied' } }
        : { json: { enabled: true, active: null } },
    )
  })
  await page.goto(
    '/iframe.html?id=heard-liven-profile-preview--managed-profile-choice&viewMode=story',
  )
  await page.getByRole('button', { name: 'Link Liven profile', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText(
    'Liven has not allowed Heard to link this agent yet',
  )
  await page.getByRole('button', { name: 'Copy setup prompt' }).click()
  const field = page.getByRole('textbox', { name: 'Agent Liven setup prompt' })
  await expect(page.getByRole('alert')).toContainText('Could not copy the setup prompt')
})

test('personal profile choices stay usable when Liven is unavailable', async ({ page }) => {
  await page.route('**/api/liven/profile-link', (route) =>
    route.fulfill({ json: { enabled: false } }),
  )
  for (const width of [390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`${choiceStory}&globals=theme:${width === 1440 ? 'dark' : 'light'}`)
    await expect(page.getByRole('status')).toContainText('not available yet')
    await expect(page.getByRole('button', { name: 'Create Liven character' })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Link existing Liven profile' })).toBeDisabled()
    await page.getByRole('link', { name: 'Keep basic Heard profile' }).click()
    await expect(page).toHaveURL(/#heard-basic-profile$/)
    await page.getByLabel('Your name').fill('Alex updated')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-personal-profile-${width}.png`, fullPage: true })
  }
})

for (const mode of ['create', 'select']) {
  test(`personal profile ${mode} sends only the current account and intent`, async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem(
        'heard.session',
        JSON.stringify({
          userId: '@alex:heard.test',
          accessToken: 'fixture-only',
          deviceId: 'fixture',
          homeserverUrl: 'https://matrix.heard.test',
        }),
      ),
    )
    let submitted: unknown
    await page.route('**/api/liven/profile-link', async (route) => {
      if (route.request().method() === 'POST') {
        submitted = route.request().postDataJSON()
        await route.fulfill({
          json: { authorizationUrl: 'https://liven.test/authorize?intent=fixture' },
        })
      } else await route.fulfill({ json: { enabled: true, active: null } })
    })
    await page.route('https://liven.test/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<p>Liven handoff fixture</p>' }),
    )
    await page.goto(choiceStory)
    await page
      .getByRole('button', {
        name: mode === 'create' ? 'Create Liven character' : 'Link existing Liven profile',
      })
      .click()
    await expect(page).toHaveURL('https://liven.test/authorize?intent=fixture')
    expect(submitted).toEqual({ targetUserId: '@alex:heard.test', mode, autoApply: true })
  })
}

test('failed availability checks can be retried without hiding the basic editor', async ({
  page,
}) => {
  let checks = 0
  await page.route('**/api/liven/profile-link', async (route) => {
    checks += 1
    await route.fulfill(
      checks === 1 ? { status: 503, body: '' } : { json: { enabled: true, active: null } },
    )
  })
  await page.goto(choiceStory)
  await expect(page.getByRole('alert')).toContainText('Could not check')
  await expect(page.getByLabel('Your name')).toBeEnabled()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: 'Create Liven character' })).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('linked profiles offer updates and can return to a basic profile', async ({ page }) => {
  const intentId = '4d96da49-4d12-4a72-9eac-417141eb0fe3'
  await page.route('**/api/liven/profile-link', (route) =>
    route.fulfill({
      json: { enabled: true, active: { intentId, editUrl: 'https://liven.example/#characters' } },
    }),
  )
  await page.route('**/api/liven/profile-link/preview?*', (route) =>
    route.fulfill({ json: { disconnected: true } }),
  )
  await page.goto(choiceStory)
  await page.getByText('Manage', { exact: true }).click()
  await expect(page.getByRole('link', { name: 'Edit in Liven' })).toHaveAttribute(
    'href',
    'https://liven.example/#characters',
  )
  await expect(page.getByRole('link', { name: 'Adjust avatar crop' })).toHaveAttribute(
    'href',
    `/settings/profile/liven?intent=${intentId}`,
  )
  await expect(page.getByRole('button', { name: 'Create Liven character' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Disconnect Liven' }).click()
  await expect(page.getByRole('button', { name: 'Create Liven character' })).toBeEnabled()
})

test('managed agent profile choice uses the agent target and hides unavailable connections', async ({
  page,
}) => {
  let enabled = false
  await page.route('**/api/liven/profile-link*', async (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({
        targetUserId: '@ai.elon_management:heard.test',
        mode: 'select',
        autoApply: true,
      })
      await route.fulfill({ status: 400, contentType: 'application/json', body: '{}' })
    } else {
      expect(new URL(route.request().url()).searchParams.get('target')).toBe(
        '@ai.elon_management:heard.test',
      )
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ enabled }) })
    }
  })
  await page.goto(
    '/iframe.html?id=heard-liven-profile-preview--managed-profile-choice&viewMode=story',
  )
  await expect(page.getByRole('button', { name: 'Link Liven profile', exact: true })).toHaveCount(0)
  enabled = true
  for (const width of [390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.reload()
    await page.getByRole('button', { name: 'Link Liven profile', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('Could not connect')
    await page.screenshot({ path: `/tmp/heard-elon-liven-${width}.png` })
  }
})
test('choose an existing target without overflow on phone and desktop', async ({ page }) => {
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-liven-profile-preview--target-selection&viewMode=story')
    await page.getByRole('radio', { name: 'My agent Your agent' }).check()
    await page.getByRole('button', { name: 'Continue to Liven' }).click()
    await expect(page.getByRole('alert')).toContainText('Could not connect')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-liven-target-${width}.png`, fullPage: true })
  }
})

for (const width of [320, 390, 820, 1440]) {
  test(`connected Liven status stays compact at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.route('**/api/liven/profile-link*', (route) =>
      route.fulfill({
        json: {
          enabled: true,
          active: {
            intentId: '4d96da49-4d12-4a72-9eac-417141eb0fe3',
            editUrl: 'https://liven.example/#characters',
          },
        },
      }),
    )
    await page.goto(
      '/iframe.html?id=heard-liven-profile-preview--managed-profile-choice&viewMode=story',
    )
    const status = page.getByText('Connected to Liven', { exact: true })
    const manage = page.getByText('Manage', { exact: true })
    await expect(status).toBeVisible()
    await expect(page.locator('summary img[src^="/liven-logo.svg"]')).toBeVisible()
    await page.reload()
    await expect(status).toBeVisible()
    const statusBox = await status.boundingBox()
    const manageBox = await manage.boundingBox()
    expect(Math.abs(statusBox!.y - manageBox!.y)).toBeLessThan(2)
    await expect(page.getByRole('heading', { name: 'Liven profile' })).toHaveClass('sr-only')
    const summary = page.locator('summary')
    expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await manage.click()
    await expect(page.getByRole('button', { name: 'Disconnect Liven' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Adjust avatar crop' })).toBeVisible()
    await page.screenshot({ path: `/tmp/heard-liven-connected-${width}.png` })
  })
}

test('linked preview saves changes instead of offering to link again', async ({ page }) => {
  await page.goto('/iframe.html?id=heard-liven-profile-preview--linked&viewMode=story')
  await expect(page.getByRole('heading', { name: 'Update your linked profile' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Use this profile' })).toHaveCount(0)
})

for (const width of [320, 1440]) {
  test(`connection skeleton and stable identity at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/iframe.html?id=heard-liven-profile-preview--connecting&viewMode=story')
    await expect(page.getByRole('status')).toHaveAttribute('aria-busy', 'true')
    await expect(page.getByRole('status')).toContainText('Updating your Heard profile')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-connection-skeleton-${width}.png` })
    await page.goto('/iframe.html?id=heard-liven-profile-preview--profile-arrives&viewMode=story')
    const identity = page.getByTestId('profile-name')
    await expect(identity).toHaveCount(1)
    await identity.evaluate((node) => Object.assign(node, { originalIdentity: true }))
    const update = page.getByRole('button', { name: 'Update profile' })
    await update.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('profile-bio')).toHaveText('A warm, practical assistant.')
    await expect(identity).toHaveCount(1)
    expect(
      await identity.evaluate((node) =>
        Boolean((node as HTMLElement & { originalIdentity?: boolean }).originalIdentity),
      ),
    ).toBe(true)
    await page.reload()
    await expect(identity).toHaveCount(1)
  })
}

test('connection check has a skeleton and a recoverable error instead of disappearing', async ({
  page,
}) => {
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  let fail = true
  await page.route('**/api/liven/profile-link*', async (route) => {
    await pending
    await route.fulfill(
      fail
        ? { status: 503, json: { error: 'unavailable' } }
        : { json: { enabled: true, active: { intentId: '4d96da49-4d12-4a72-9eac-417141eb0fe3' } } },
    )
  })
  await page.goto(
    '/iframe.html?id=heard-liven-profile-preview--managed-profile-choice&viewMode=story',
  )
  await expect(page.getByTestId('liven-profile-loading')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Link Liven profile' })).toHaveCount(0)
  release()
  await expect(page.getByRole('alert')).toContainText('Could not check')
  fail = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Connected to Liven', { exact: true })).toBeVisible()
})
