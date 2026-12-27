// Disposable local installer smoke test. Never accept a remote URL. Suppress Playwright
// error text because it can contain a private fragment, cookies or form values.
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { randomUUID, createHmac } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { parseEnv } from 'node:util'
import assert from 'node:assert/strict'
const { chromium } = createRequire(new URL('../apps/web/package.json', import.meta.url))(
  '@playwright/test',
)
const state = process.argv[2]
assert(/^\/tmp\/heard-[a-zA-Z0-9./_-]+$/.test(state) && !state.includes('..'))
assert.equal(parseEnv(readFileSync(state + '/instance.env', 'utf8')).PROFILE, 'local')
const origin = 'http://localhost:3000'
const api = origin + '/api/operator/local'
function link() {
  const result = spawnSync(
    'script',
    ['-qec', './heard setup-link --local --state ' + state, '/dev/null'],
    { encoding: 'utf8' },
  )
  return result.stdout?.match(/http:\/\/localhost:3000\/server-admin\/setup#[a-f0-9]{64}/)?.[0]
}
function totp(secret) {
  const bits = [...secret]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('')
  const key = Buffer.from(bits.match(/.{8}/g).map((s) => parseInt(s, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const h = createHmac('sha1', key).update(counter).digest()
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0')
}
const browser = await chromium.launch(
  existsSync('/usr/bin/chromium') ? { executablePath: '/usr/bin/chromium' } : {},
)
let phase = 'private link'
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(12000)
  const post = (data, from = origin) => page.request.post(api, { data, headers: { Origin: from } })
  const old = link(),
    url = link()
  assert(old && url && old !== url)
  assert.equal((await post({ action: 'start', token: old.split('#')[1] })).status(), 403)
  assert.equal(
    (await post({ action: 'start', token: url.split('#')[1] }, 'https://example.org')).status(),
    403,
  )
  assert.equal((await page.request.get(origin + '/api/operator')).status(), 403)
  phase = 'layout'
  const check = async () => {
    for (const width of [320, 390, 820, 1180, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' })
      assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
    }
  }
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const fill = (id, val) => page.locator('#' + id).fill(val)
  const next = async () => {
    await check()
    await click('Continue')
  }
  await page.goto(url)
  await fill('site', 'Test community')
  assert(!page.url().includes('#'))
  phase = 'server country'
  await click('Continue')
  assert(await page.locator('#server-country').evaluate((el) => el.validity.valueMissing))
  await page.selectOption('#server-country', 'AU')
  phase = 'logo picker'
  const preview = page.getByAltText('Server logo preview')
  const choose = page.getByRole('button', { name: 'Choose logo' })
  const logoFile = {
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: readFileSync(new URL('../apps/web/public/icon-192.png', import.meta.url)),
  }
  const picker = async (button, file) => {
    const waiting = page.waitForEvent('filechooser')
    await button.press('Enter')
    await (await waiting).setFiles(file)
  }
  await check()
  await picker(choose, logoFile)
  await preview.waitFor()
  await check()
  const selected = await preview.getAttribute('src')
  assert(selected.startsWith('data:image/png;base64,'))
  const change = page.getByRole('button', { name: 'Change logo' })
  await picker(change, { ...logoFile, buffer: Buffer.alloc(2000001) })
  await page.getByText('Choose an image no larger than 2 MB.').waitFor()
  assert((await preview.getAttribute('src')) === selected)
  await click('Remove')
  await picker(choose, logoFile)
  await preview.waitFor()
  await click('Remove')
  for (const method of ['drop', 'paste']) {
    phase = 'logo ' + method
    await page.evaluate(async (method) => {
      const data = new DataTransfer()
      const blob = await (await fetch('/icon-192.png')).blob()
      data.items.add(new File([blob], 'logo.png', { type: 'image/png' }))
      const event =
        method === 'drop'
          ? new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })
          : new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
      document.querySelector('button[aria-label="Choose logo"]').dispatchEvent(event)
    }, method)
    await preview.waitFor()
    if (method === 'drop') await click('Remove')
  }
  assert((await preview.getAttribute('src')) === selected)
  await click('Remove')
  phase = 'SVG font'
  const textLogo = async (font) => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><text style="font-family:' +
      font +
      '" x="2" y="58" font-size="32"><tspan>Test</tspan></text></svg>'
    await picker(choose, { name: 'text.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) })
    await preview.waitFor()
    const result = await preview.evaluate(async (img) => {
      await img.decode()
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0, 0, 96, 96).data.some((x) => x) ? img.src : null
    })
    await click('Remove')
    assert(result)
    return result
  }
  assert.equal(await textLogo('serif'), await textLogo('Arial, Helvetica, sans-serif'))
  phase = 'SVG file picker'
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="red"/></svg>'
  const svgFile = { name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) }
  const accept = await page.locator('input[type=file]').getAttribute('accept')
  assert(accept.includes('image/svg+xml') && accept.includes('.svg'))
  await picker(choose, svgFile)
  await preview.waitFor()
  const converted = await preview.getAttribute('src')
  assert(converted.startsWith('data:image/png;base64,'))
  assert(
    await preview.evaluate(async (image) => {
      await image.decode()
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0)
      return (
        image.naturalWidth === 96 &&
        image.naturalHeight === 96 &&
        ctx.getImageData(48, 48, 1, 1).data.join(',') === '255,0,0,255' &&
        ctx.getImageData(48, 8, 1, 1).data[3] === 0
      )
    }),
  )
  await picker(change, { ...svgFile, buffer: Buffer.from('<svg') })
  await page.getByText('Could not read this image. Try a different file.').waitFor()
  assert((await preview.getAttribute('src')) === converted)
  for (const method of ['drop', 'paste', 'clipboard']) {
    phase = 'SVG ' + method
    await click('Remove')
    await page.evaluate(
      ({ method, svg }) => {
        const data = new DataTransfer()
        if (method === 'clipboard') data.setData('image/svg+xml', svg)
        else
          data.items.add(
            new File([svg], 'logo.SVG', { type: method === 'drop' ? '' : 'image/svg+xml' }),
          )
        document.querySelector('button[aria-label="Choose logo"]').dispatchEvent(
          method === 'drop'
            ? new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })
            : new ClipboardEvent('paste', {
                clipboardData: data,
                bubbles: true,
                cancelable: true,
              }),
        )
      },
      { method, svg },
    )
    await preview.waitFor()
    assert((await preview.getAttribute('src')) === converted)
  }
  await next()
  await click('Back')
  await preview.waitFor()
  assert((await preview.getAttribute('src')) === converted)
  await next()
  phase = 'account'
  const password = randomUUID(),
    login = 'testowner'
  if (await page.locator('#name').isEditable()) await fill('name', 'Local Test')
  await fill('username', login)
  if (await page.locator('#email').isEditable()) await fill('email', 'owner@example.org')
  const ownerEmail = await page.locator('#email').inputValue()
  await fill('password', password)
  await fill('repeat', password)
  phase = 'mobile formatting'
  await fill('mobile', '123')
  await next()
  assert.equal(await page.locator('#mobile').getAttribute('aria-invalid'), 'true')
  await fill('mobile', '0412 345 678')
  await page.locator('#mobile').press('Tab')
  assert.equal(await page.locator('#mobile').inputValue(), '+61 412 345 678')
  assert.equal(await page.locator('#mobile').getAttribute('aria-invalid'), 'false')
  await next()
  phase = 'authenticator'
  const secret = await page.locator('details code').textContent()
  const code = totp(secret)
  await fill('code', code)
  await check()
  await click('Verify code')
  const codes = (await page.locator('pre').textContent()).split('\n')
  assert.equal(new Set(codes).size, 10)
  await page.getByRole('checkbox').check()
  await next()
  phase = 'optional providers and invitations'
  await page.getByText(/choose your own providers/i).waitFor()
  assert(!(await page.getByText(/Kudosity|Resend/).count()))
  await check()
  await click('Skip for now')
  await page.getByRole('checkbox').uncheck()
  await next()
  await check()
  phase = 'country and phone API validation'
  await page.getByText('Server country · Australia').waitFor()
  const site = { name: 'Test community', description: '', requests: false, logo: '', country: 'AU' }
  const launch = {
    action: 'launch',
    name: 'Local Test',
    username: login,
    email: ownerEmail,
    password,
    site,
    mobile: '123',
  }
  assert.equal((await post(launch)).status(), 400)
  for (const country of ['ZZ', undefined])
    assert.equal((await post({ ...launch, mobile: '', site: { ...site, country } })).status(), 400)
  phase = 'activation'
  const finished = page.waitForResponse((r) => r.url() === api && r.request().method() === 'POST')
  await click('Launch server')
  assert.equal((await finished).status(), 200)
  phase = 'console'
  await page
    .getByText(/Primary owner ·/)
    .first()
    .waitFor()
  assert.equal((await page.request.get(origin + '/api/operator')).status(), 200)
  assert.equal((await page.request.get(origin + '/server-admin/setup')).status(), 404)
  assert.equal((await post({ action: 'start', token: url.split('#')[1] })).status(), 403)
  assert(!link())
  await page.getByText('Australia', { exact: true }).waitFor()
  const publicSite = (await (await page.request.get(api)).json()).site
  assert.equal(publicSite.requests, false)
  assert(!('country' in publicSite))
  phase = 'delivery provider settings'
  await page.locator('a[href$="#delivery"]').filter({ visible: true }).first().click()
  const delivery = page.locator('#delivery')
  const chooseService = async (channel, provider) => {
    const section = delivery.getByRole('region', { name: channel + ' delivery', exact: true })
    await section.getByLabel(channel + ' provider').selectOption(provider)
    return section
  }
  const mail = await chooseService('Email', 'sendgrid')
  const key = randomUUID()
  await mail.locator('[name=sender]').fill('team@example.org')
  await mail.locator('[name=region]').selectOption('eu')
  await mail.locator('[name=apiKey]').fill(key)
  await mail.getByRole('checkbox').check()
  await click('Save email settings')
  await mail.getByRole('button', { name: 'Test email' }).waitFor()
  const sms = await chooseService('SMS', 'twilio')
  await sms.locator('[name=sender]').fill('Community')
  await sms.locator('[name=identifier]').fill('AC' + '1'.repeat(32))
  await sms.locator('[name=apiKey]').fill(key)
  await sms.getByRole('checkbox').check()
  await click('Save SMS settings')
  await sms.getByRole('button', { name: 'Test SMS' }).waitFor()
  await chooseService('Email', 'mailgun')
  await mail.getByText(/will pause SendGrid/).waitFor()
  await mail.locator('[name=sender]').fill('hello@example.org')
  await mail.locator('[name=region]').selectOption('us')
  await mail.locator('[name=identifier]').fill('mg.example.org')
  await mail.locator('[name=apiKey]').fill(key)
  await click('Save email settings')
  await mail.getByRole('button', { name: 'Manage connection' }).waitFor()
  const active = async () => {
    const data = await (await page.request.get(origin + '/api/operator')).json()
    assert(!JSON.stringify(data).includes(key))
    assert(data.providers.every((p) => !('encrypted_key' in p)))
    return data.providers
      .filter((p) => p.enabled)
      .map((p) => p.provider)
      .sort()
  }
  assert.deepEqual(await active(), ['sendgrid', 'twilio'])
  await mail.getByRole('button', { name: 'Manage connection' }).click()
  await mail.getByLabel('Enable email').check()
  await click('Save email settings')
  await mail.getByRole('button', { name: 'Test email' }).waitFor()
  assert.deepEqual(await active(), ['mailgun', 'twilio'])
  phase = 'SMTP settings'
  await chooseService('Email', 'smtp')
  await mail.getByText(/will pause Mailgun/).waitFor()
  const port = mail.locator('[name=smtpPort]')
  const security = mail.locator('[name=smtpSecurity]')
  assert.equal(await port.inputValue(), '587')
  await security.selectOption('tls')
  assert.equal(await port.inputValue(), '465')
  await port.fill('587')
  assert.equal(await security.inputValue(), 'starttls')
  const loginRequired = mail.getByLabel('Mail server requires a login')
  await loginRequired.uncheck()
  assert.equal(await mail.locator('[name=smtpPassword]').count(), 0)
  await loginRequired.check()
  await check()
  await mail.locator('[name=sender]').fill('hello@example.org')
  await mail.locator('[name=smtpHost]').fill('mail.example.org')
  await mail.locator('[name=smtpUser]').fill('fixture-user')
  await mail.locator('[name=smtpPassword]').fill(key)
  await mail.getByLabel('Enable email').check()
  await click('Save email settings')
  await mail.getByRole('button', { name: 'Test email' }).waitFor()
  assert.deepEqual(await active(), ['smtp', 'twilio'])
  await mail.getByRole('button', { name: 'Manage connection' }).click()
  assert.equal(await mail.locator('[name=smtpPassword]').count(), 0)
  await mail.getByLabel('Replace SMTP settings').check()
  assert.equal(await mail.locator('[name=smtpPassword]').inputValue(), '')
  await mail.getByRole('button', { name: 'Cancel' }).click()
  await chooseService('SMS', 'sinch')
  await chooseService('Email', 'email-relay')
  await mail.getByText('How to connect another provider').click()
  await check()
  await page.locator('a[href$="#overview"]').filter({ visible: true }).first().click()
  phase = 'logout'
  await click('Sign out of admin')
  await page.locator('#login').waitFor()
  assert.equal((await page.request.get(origin + '/api/operator')).status(), 403)
  phase = 'sign in and replay protection'
  const sign = (code) => post({ action: 'login', login, password, code })
  assert.equal((await sign(code)).status(), 403)
  assert.equal((await sign(codes[0])).status(), 200)
  assert.equal((await sign(codes[0])).status(), 403)
  await page.context().clearCookies()
  while (code === totp(secret)) await page.waitForTimeout(1000)
  await fill('login', login)
  await fill('password', password)
  await fill('code', totp(secret))
  await click('Sign in')
  await page
    .getByText(/Primary owner ·/)
    .first()
    .waitFor()
  await page.goto(origin)
  await page.getByText('Test community', { exact: true }).waitFor()
  await page.locator('main img').waitFor()
  assert((await page.locator('main img').getAttribute('src')) === converted)
  console.log(
    'PASS: SMTP settings, provider switching, credential privacy, country selection, mobile normalization, private server location, SVG text fonts, SVG conversion, aspect ratio, SVG clipboard, keyboard logo selection, invalid replacement, reselect, drop, paste, logo persistence, link rotation, origin, protected APIs, six steps, five widths, branding, admin console, closed setup, sign out, TOTP, recovery and replay checks',
  )
} catch (e) {
  console.error(
    'Failed at',
    phase,
    e.name,
    typeof e.actual === 'number' ? e.actual : '',
    e.stack?.match(/test-local-owner.mjs:\d+/)?.[0] ?? '',
  )
  process.exitCode = 1
} finally {
  await browser.close()
}
