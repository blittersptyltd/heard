import { expect, test } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`choose and unlink a Liven character on its agent profile at ${width}px`, async ({
    page,
  }) => {
    const agent = '@ai.nova:example.test'
    const companion = '@ai.hm_0123456789abcdef0123:example.test'
    const id = 'f8e58385-6385-4fc9-8e56-99185a20722e'
    const savedLinks = [
      {
        agent_id: agent,
        character_id: 'nova',
        mode: 'compact',
        chats: [
          { agent_id: agent, chat: 'original' },
          { agent_id: companion, chat: 'direct' },
        ],
        sync_profile: false,
        last_read: null,
      },
    ]
    let paired = false
    let wrote = false
    let showAccount!: () => void
    let finishLink!: () => void
    const loading = new Promise<void>((resolve) => {
      showAccount = resolve
    })
    const linking = new Promise<void>((resolve) => {
      finishLink = resolve
    })
    await page.route('**/api/integrations/liven/member', async (r) => {
      if (r.request().method() === 'POST') {
        const action = paired ? 'unpair' : 'pair'
        expect(r.request().postDataJSON()).toEqual({
          action,
          character: 'nova',
          agent,
          id,
          ...(action === 'pair' ? { companion } : {}),
        })
        if (action === 'pair') await linking
        paired = !paired
        wrote = true
        return r.fulfill({ json: { id, ok: true, links: paired ? savedLinks : [] } })
      }
      if (wrote) return r.fulfill({ status: 503, json: { error: 'Unexpected account reload' } })
      await loading
      return r.fulfill({
        json: {
          connected: true,
          account: 'owner@example.test',
          id,
          agents: [agent, companion],
          characters: [{ id: 'nova', name: 'Nova' }],
          links: [],
        },
      })
    })
    await page.emulateMedia({ colorScheme: width === 390 || width === 1180 ? 'dark' : 'light' })
    await page.setViewportSize({ width, height: 900 })
    await page.goto(
      '/iframe.html?id=heard-settings-liven-account--agent-profile&viewMode=story&globals=theme:' +
        (width === 390 || width === 1180 ? 'dark' : 'light'),
    )
    await expect(page.getByRole('status')).toContainText('Loading Liven profile and context')
    showAccount()
    const select = page.getByRole('combobox', { name: 'Liven character' })
    await select.selectOption('nova')
    await expect(select).toHaveCSS('appearance', 'none')
    await expect(select).toHaveCSS('padding-inline-end', '44px')
    await expect(select).toHaveCSS('background-position', 'calc(100% - 14px) 50%')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    if (width === 390) await page.screenshot({ path: '/tmp/heard-agent-character-picker.png' })
    await page.getByRole('button', { name: 'Link character' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: 'Linking…' })).toBeDisabled()
    finishLink()
    const delivery = page.getByRole('combobox', { name: 'Context delivery' })
    await expect(
      page.getByText('Direct and Social Chat use this character’s context.', { exact: false }),
    ).toBeVisible()
    await expect(page.getByRole('checkbox', { name: /Social profile/ })).toBeVisible()
    await expect(page.getByText('Allow shoot production')).toHaveCount(0)
    await expect(delivery).toHaveValue('compact')
    await expect(delivery).toHaveCSS('padding-inline-end', '44px')
    if (width === 390 || width === 1180)
      await page.screenshot({ path: '/tmp/heard-liven-feedback-' + width + '.png' })
    await page.getByRole('button', { name: 'Unlink character' }).click()
    await expect(select).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
}
