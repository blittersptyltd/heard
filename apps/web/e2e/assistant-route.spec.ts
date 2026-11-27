import { expect, test } from '@playwright/test'
import { assistantPermissionsHref } from '../src/lib/assistant-links'

test('assistant links and reloads deliver the literal account ID to the permissions page', async ({
  browser,
}) => {
  // Exercise the real Next route without signing in or changing any account. The initial
  // server payload must hand the client the same ID that /api/agents returns.
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  try {
    const userId = '@agent.brad.personalbrandingexpert:heard.test'
    const href = assistantPermissionsHref(userId)
    await page.goto('/settings/agents')
    await page.setContent(`<a href="${href}">Permissions</a>`)
    await page.getByRole('link', { name: 'Permissions' }).click()
    for (const reload of [false, true]) {
      if (reload) await page.reload()
      await expect(page.getByRole('heading', { name: 'Assistant permissions' })).toBeVisible()
      const scripts = await page.locator('script').allTextContents()
      const payload = scripts
        .flatMap((script) => {
          const match = script.match(/^self\.__next_f\.push\((\[[\s\S]*\])\)$/)
          return match ? [JSON.parse(match[1])[1]] : []
        })
        .join('')
      expect(payload).toContain(`"agentId":"${userId}"`)
      expect(payload).not.toContain(`"agentId":"${encodeURIComponent(userId)}"`)
    }
    const close = page.getByRole('link', { name: 'Close settings' })
    await expect(close).toHaveAttribute('href', '/agents')
    await page.goto(href + '?from=assistants')
    await page.reload()
    await close.click()
    await expect(page).toHaveURL(/\/settings\/agents$/)
  } finally {
    await context.close()
  }
})

test('persona settings route opens for either Summer identity and returns to Your agents', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL })
  try {
    const page = await context.newPage()
    for (const [i, width] of [390, 820, 1180, 1440].entries()) {
      await page.setViewportSize({ width, height: 950 })
      const id = i % 2 ? '@ai.summer:heard.test' : '@ai.hm_0123456789abcdef0123:heard.test'
      await page.goto(assistantPermissionsHref(id))
      await expect(page.getByRole('heading', { name: 'Agent settings', exact: true })).toBeVisible()
      await expect(page.getByText('Loading agent settings…')).toBeVisible()
      await page.getByRole('link', { name: 'Close settings', exact: true }).click()
      await expect(page).toHaveURL(/\/agents$/)
    }
  } finally {
    await context.close()
  }
})
