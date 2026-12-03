import { expect, test } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`choose and unlink a Liven character on its agent profile at ${width}px`, async ({
    page,
  }) => {
    const agent = '@ai.nova:example.test'
    const id = 'f8e58385-6385-4fc9-8e56-99185a20722e'
    let paired = false
    await page.route('**/api/integrations/liven/member', (r) => {
      if (r.request().method() === 'POST') {
        const action = paired ? 'unpair' : 'pair'
        expect(r.request().postDataJSON()).toEqual({ action, character: 'nova', agent, id })
        paired = !paired
        return r.fulfill({ json: { ok: true } })
      }
      return r.fulfill({
        json: {
          connected: true,
          account: 'owner@example.test',
          id,
          agents: [agent],
          characters: [{ id: 'nova', name: 'Nova' }],
          links: paired
            ? [
                {
                  agent_id: agent,
                  character_id: 'nova',
                  mode: 'compact',
                  sync_profile: false,
                  last_read: null,
                },
              ]
            : [],
        },
      })
    })
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-settings-liven-account--agent-profile&viewMode=story')
    const select = page.getByRole('combobox', { name: 'Liven character' })
    await select.selectOption('nova')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    if (width === 390) await page.screenshot({ path: '/tmp/heard-agent-character-picker.png' })
    await page.getByRole('button', { name: 'Link character' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('combobox', { name: 'Context delivery' })).toHaveValue('compact')
    await page.getByRole('button', { name: 'Unlink character' }).click()
    await expect(select).toBeVisible()
  })
}
