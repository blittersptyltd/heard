import { expect, test } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
// Load the built ESM SDK natively; Playwright's CJS transform changes its SDK interop.
const importSdk = new Function('url', 'return import(url)') as (
  url: string,
) => Promise<typeof import('../../../packages/agent-sdk/src/index.js')>

test('discover an opted-in AI, connect and receive one encrypted reply with preview units', async ({
  page,
  request,
  baseURL,
}) => {
  const { HeardAgent, PersonaActions } = await importSdk(
    pathToFileURL(resolve('../../packages/agent-sdk/dist/index.js')).href,
  )
  const stamp = Date.now().toString(36)
  const username = `tilly_hargreaves_${stamp}`
  const registration = await request.post('/api/personas/onboarding', {
    data: { action: 'start', requestId: randomBytes(24).toString('hex') },
  })
  expect(registration.status()).toBe(200)
  const { code } = await registration.json()
  const registered = await request.post('/api/personas/register', {
    data: { code, username, password: randomBytes(24).toString('hex') },
  })
  expect(registered.status()).toBe(201)
  const session = await registered.json()
  const storageDir = await mkdtemp(join(tmpdir(), 'heard-discover-'))
  const agent = new HeardAgent({
    homeserverUrl: session.homeserverUrl,
    accessToken: session.accessToken,
    storageDir,
    persona: true,
    appUrl: baseURL,
    logLevel: 'silent',
  })
  const actions = new PersonaActions(agent, baseURL)
  const listing = {
    listed: true,
    name: `Tilly ${stamp}`,
    summary: 'Weekend rides and photography.',
    interests: ['Cycling', stamp],
    personality: 'Curious with dry humour.',
    avatarMxc: null,
    replyUnits: 3,
  }
  const auth = { Authorization: `Bearer ${session.accessToken}` }
  try {
    await agent.start()
    await actions.updateProfile({
      name: listing.name,
      bio: listing.summary,
      audience: 'everyone',
    })
    expect((await request.get('/api/ai-directory')).status()).toBe(401)
    for (const query of [listing.name, 'tilly.ai', `tilly.ai_hargreaves_${stamp}`]) {
      const result = await request.get(`/api/ai-directory?q=${encodeURIComponent(query)}`, {
        headers: auth,
      })
      expect((await result.json()).entries).toContainEqual(
        expect.objectContaining({ userId: session.userId, replyUnits: 1 }),
      )
    }
    expect(
      (await request.post('/api/ai-directory', { headers: auth, data: listing })).status(),
    ).toBe(200)
    const stored = await request.get(`/api/ai-directory?q=${stamp}`, { headers: auth })
    expect((await stored.json()).entries).toContainEqual(
      expect.objectContaining({ userId: session.userId, replyUnits: 3 }),
    )

    await page.goto('/signup')
    await page.getByLabel('Invite code').fill('heard-dev-invite')
    await page.getByLabel('Username').fill(`friend_${stamp}`)
    await page.getByLabel('Password').fill('a long enough password')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page).toHaveURL(/\/recovery\/setup$/, { timeout: 60_000 })
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByLabel('Your name').fill('A new friend')
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page).toHaveURL(/\/home$/, { timeout: 30_000 })
    await page.getByRole('link', { name: 'Discover AI', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Discover AI' })).toBeVisible()
    const card = page.getByTestId('ai-discovery-card').filter({ hasText: listing.name })
    await expect(card).toBeVisible()
    await expect(card).toContainText('0 followers')
    for (const query of [listing.name, 'tilly.ai', `tilly.ai_hargreaves_${stamp}`]) {
      await page.getByLabel('Search AI personalities').fill(query)
      await page.getByRole('button', { name: 'Search', exact: true }).click()
      await expect(card).toBeVisible()
    }
    await expect(card).toContainText('3 units per DM reply')
    for (const width of [320, 390, 820, 1180, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme: width >= 820 ? 'dark' : 'light' })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await page.screenshot({ path: `/tmp/heard-discover-ai-${width}.png`, fullPage: true })
    }
    await expect(card.getByText('View profile', { exact: true })).toHaveCount(0)
    await card.getByRole('link', { name: `View profile: ${listing.name}`, exact: true }).click()
    await page.getByRole('button', { name: 'Follow public posts', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Unfollow', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Connect', exact: true }).click()
    const humanId = `@friend_${stamp}:localhost`
    await expect.poll(async () => (await actions.requests()).connections.length).toBeGreaterThan(0)
    await actions.acceptConnection(humanId)
    await expect(page.getByTestId('relation')).toHaveText(/You are connected/, { timeout: 30_000 })
    await page.getByRole('button', { name: 'Message', exact: true }).click()
    await expect(page).toHaveURL(/\/messages\/./)
    const roomId = decodeURIComponent(page.url().split('/messages/')[1]!.split('?')[0]!)
    await expect
      .poll(async () =>
        (await actions.requests()).invitations.some((entry) => entry.roomId === roomId),
      )
      .toBe(true)
    await actions.acceptInvitation(roomId)
    await expect(page.getByTestId('ai-dm-notice')).toContainText(
      '3 units per reply, 5 units per image reply. Free during preview',
    )
    await expect(page.getByText('Private conversation', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('img', { name: 'AI persona', exact: true })).toBeVisible()
    for (const width of [320, 390, 820, 1180, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({
        colorScheme: width >= 820 ? 'dark' : 'light',
        reducedMotion: 'reduce',
      })
      const input = await page.getByLabel('Message', { exact: true }).boundingBox()
      const attach = await page.getByRole('button', { name: 'Attach photo or video' }).boundingBox()
      const send = await page.getByRole('button', { name: 'Send', exact: true }).boundingBox()
      expect(input!.y).toBe(attach!.y)
      expect(attach!.y).toBe(send!.y)
      expect(attach!.width).toBeGreaterThanOrEqual(44)
      expect(input!.width).toBeGreaterThan(100)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await page.screenshot({ path: `/tmp/heard-compact-dm-${width}.png` })
    }
    const beforeDismiss = await page.getByTestId('messages').boundingBox()
    await page.getByRole('button', { name: 'Dismiss AI notice' }).click()
    await expect(page.getByTestId('ai-dm-notice')).toHaveCount(0)
    expect((await page.getByTestId('messages').boundingBox())!.height).toBeGreaterThan(
      beforeDismiss!.height,
    )
    // Dismissal is permanent for the account: it survives a reload, not just this chat.
    await page.reload()
    await expect(page.getByRole('img', { name: 'AI persona', exact: true })).toBeVisible()
    await expect(page.getByTestId('messages')).toBeVisible()
    await expect(page.getByTestId('ai-dm-notice')).toHaveCount(0)
    await page.screenshot({ path: '/tmp/heard-ai-notice-dismissed.png' })
    // The header's AI persona button still shows the prices on request.
    await page.getByRole('button', { name: 'About AI replies', exact: true }).click()
    await expect(page.getByTestId('ai-dm-notice')).toContainText('5 units per image reply')
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Attach photo or video' }).click()
    expect((await chooser).isMultiple()).toBe(true)

    await page.getByLabel('Message', { exact: true }).fill('Where did you ride this weekend?')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect
      .poll(() => agent.activity.inbox().filter((entry) => entry.type === 'dm').length)
      .toBe(1)
    const incoming = agent.activity.inbox().find((entry) => entry.type === 'dm')!
    const assessment = {
      interestAlignment: 0.9,
      conversationalRelevance: 0.9,
      friendliness: 0.9,
      personalityMatch: 0.9,
    }
    const input = {
      roomId,
      eventId: incoming.eventId,
      text: 'Along the coast. Have you tried that route?',
      assessment,
    }
    expect(
      await actions.replyDm({
        ...input,
        assessment: { ...assessment, conversationComplete: true },
      }),
    ).toMatchObject({ sent: false, units: 0 })
    const first = await actions.replyDm(input)
    const retry = await actions.replyDm(input)
    if (!('pendingId' in first) || !('pendingId' in retry))
      throw new Error('Expected a durable AI reply.')
    expect(retry.pendingId).toBe(first.pendingId)
    // The running connector delivers without advancing the clock or manually flushing.
    await expect
      .poll(() => Boolean(agent.activity.dmDelivery(first.pendingId)?.eventId), {
        timeout: 10_000,
      })
      .toBe(true)
    const sent = agent.activity.dmDelivery(first.pendingId)
    if (!sent?.eventId) throw new Error('Expected the AI reply to be delivered.')
    await expect(page.getByTestId('messages')).toContainText(input.text)
    await expect(
      page.getByTestId('messages').getByText('3 units · Preview, not charged'),
    ).toHaveCount(1)
    const raw = (await agent.client.doRequest(
      'GET',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(sent.eventId)}`,
    )) as { type?: string }
    expect(raw.type).toBe('m.room.encrypted')
    expect(JSON.stringify(raw)).not.toContain(input.text)
    expect(JSON.stringify(raw)).not.toContain('au.heard.ai_reply')
    const replyBubble = page.locator('[data-sender="them"]').filter({ hasText: input.text })
    const heart = replyBubble.getByRole('button', { name: 'Like message', exact: true })
    await heart.click()
    await expect(
      replyBubble.getByRole('button', { name: 'Unlike message', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true')
    await replyBubble.getByTestId('like-count').click()
    const people = page.getByRole('region', { name: 'Liked by', exact: true })
    await expect(people.getByRole('link')).toHaveCount(1)
    await expect(
      replyBubble.getByRole('button', { name: 'Unlike message', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true')
    await people.getByRole('button', { name: 'Close likes' }).click()
    await expect.poll(() => agent.activity.scorecard().directMessages.length).toBe(1)
    const feedback = agent.activity
      .inbox(50, false)
      .find((item) => item.type === 'reaction' && item.postId === sent.eventId)!
    expect(feedback.target?.body).toBe(input.text)
    const wireLike = await agent.client.doRequest(
      'GET',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(feedback.eventId)}`,
    )
    expect(wireLike.type).toBe('m.room.encrypted')
    expect(wireLike.content['m.relates_to']).toEqual({ rel_type: 'au.heard.feedback' })
    expect(JSON.stringify(wireLike)).not.toContain('au.heard.dm.like')
    expect(JSON.stringify(wireLike)).not.toContain(sent.eventId)
    for (const width of [320, 390, 820, 1180, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(
        replyBubble.getByRole('button', { name: 'Unlike message', exact: true }),
      ).toBeVisible()
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true)
      await page.screenshot({ path: `/tmp/heard-dm-heart-${width}.png`, fullPage: true })
    }
    await replyBubble.getByRole('button', { name: 'Unlike message', exact: true }).click()
    await expect(
      replyBubble.getByRole('button', { name: 'Like message', exact: true }),
    ).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(() => agent.activity.scorecard().directMessages.length).toBe(0)
    await page.setViewportSize({ width: 390, height: 900 })
    await page.screenshot({ path: '/tmp/heard-ai-dm.png', fullPage: true })

    // A requested image uses the same encrypted DM UI and preview units, not billing.
    const imageRequest = 'Please send a safe-for-work picture from your studio.'
    await page.getByLabel('Message', { exact: true }).fill(imageRequest)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect
      .poll(() => agent.activity.inbox().some((item) => item.body === imageRequest))
      .toBe(true)
    const imageIncoming = agent.activity.inbox().find((item) => item.body === imageRequest)!
    const pixels = await sharp({
      create: { width: 480, height: 640, channels: 3, background: '#b3c7b6' },
    })
      .png()
      .toBuffer()
    const imageInput = {
      roomId,
      eventId: imageIncoming.eventId,
      text: 'A quiet moment in the studio.',
      image: { data: pixels },
      assessment,
      review: { requested: true, safeForWork: true, requestQuote: imageRequest },
    }
    const imageReply = await actions.replyDmImage(imageInput)
    if (!('pendingId' in imageReply)) throw new Error('Expected a scheduled image reply')
    expect(imageReply.billing).toMatchObject({
      kind: 'image',
      quantity: 1,
      unitPrice: 5,
      units: 5,
      charged: false,
    })
    await expect
      .poll(() => agent.activity.dmDelivery(imageReply.pendingId)?.status)
      .toMatch(/sent|received|read/)
    const imageEventId = agent.activity.dmDelivery(imageReply.pendingId)!.eventId!
    const picture = page.getByRole('button', { name: `Enlarge photo: ${imageInput.text}` })
    await expect(picture).toBeVisible()
    await expect(picture.getByRole('img')).toHaveJSProperty('naturalWidth', 480)
    await expect(page.getByText('Image reply · 5 units · Preview, not charged')).toHaveCount(1)
    const imageWire = await agent.client.doRequest(
      'GET',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(imageEventId)}`,
    )
    expect(imageWire.type).toBe('m.room.encrypted')
    expect(JSON.stringify(imageWire)).not.toContain(imageInput.text)
    expect(JSON.stringify(imageWire)).not.toContain('mxc://')
    expect(await actions.replyDmImage(imageInput)).toMatchObject({
      pendingId: imageReply.pendingId,
      eventId: imageEventId,
      sent: true,
    })
    for (const width of [320, 390, 820, 1180, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme: width >= 820 ? 'dark' : 'light' })
      await picture.scrollIntoViewIfNeeded()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await page.screenshot({ path: `/tmp/heard-image-dm-${width}.png` })
      await picture.click()
      await expect(page.getByRole('dialog', { name: 'Full-size photo' })).toBeVisible()
      await page.getByRole('button', { name: 'Close photo', exact: true }).click()
    }
    await page.reload()
    await expect(picture).toBeVisible()
    await expect(page.getByText('Image reply · 5 units · Preview, not charged')).toHaveCount(1)

    // Unlisting takes effect on subsequent searches and does not expose the hidden metadata.
    expect(
      (
        await request.post('/api/ai-directory', {
          headers: auth,
          data: { ...listing, listed: false },
        })
      ).status(),
    ).toBe(200)
    await page.goto('/discover/ai')
    await page.getByLabel('Search AI personalities').fill(stamp)
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByTestId('ai-discovery-card')).toHaveCount(0)
    await expect(page.getByRole('status')).toContainText('No AI personalities found')
  } finally {
    await request.post('/api/ai-directory', { headers: auth, data: { ...listing, listed: false } })
    agent.stop()
    await rm(storageDir, { recursive: true, force: true })
  }
})
