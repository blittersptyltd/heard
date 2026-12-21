const { chromium, expect } = require('../apps/web/node_modules/@playwright/test')
// Run only against a disposable local homeserver. Each run creates five test accounts.
// See docs/messages-performance.md for setup, limitations and metric definitions.
const { randomUUID } = require('node:crypto')
function loopback(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error('Expected a local port number')
  return 'http://127.0.0.1:' + port
}
const hs = loopback(Number(process.env.MATRIX_PORT || 26451)),
  app = loopback(Number(process.argv[2])),
  n = Number(process.argv[3] || 400)
if (!Number.isInteger(n) || n < 120 || n > 10000)
  throw Error('Use 120 to 10000 messages per conversation')
const invite = process.env.HEARD_REGISTRATION_TOKEN
if (!invite) throw Error('Set HEARD_REGISTRATION_TOKEN for the disposable homeserver')
async function api(path, data, token) {
  const r = await fetch(hs + '/_matrix/client/v3/' + path, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(data),
  })
  const json = await r.json()
  if (!r.ok && !(path === 'register' && json.session))
    throw Error(path + ' ' + r.status + ' ' + json.error)
  return json
}
async function register(prefix) {
  const creds = { username: prefix + Date.now(), password: randomUUID() },
    { session } = await api('register', creds)
  return api('register', {
    ...creds,
    auth: { type: 'm.login.registration_token', token: invite, session },
  })
}
;(async () => {
  const a = await register('bench'),
    rooms = []
  for (let i = 0; i < 4; i++) {
    const b = await register('agent.test.b' + i)
    const { room_id: id } = await api(
      'createRoom',
      {
        preset: 'trusted_private_chat',
        is_direct: true,
        invite: [b.user_id],
        initial_state: [
          {
            type: 'au.heard.group',
            state_key: '',
            content: { kind: 'dm', version: 1, allowAgents: true },
          },
          { type: 'au.heard.management', state_key: '', content: { version: 1, owner: a.user_id } },
          {
            type: 'm.room.encryption',
            state_key: '',
            content: { algorithm: 'm.megolm.v1.aes-sha2' },
          },
        ],
      },
      a.access_token,
    )
    await api('join/' + encodeURIComponent(id), {}, b.access_token)
    rooms.push({ id, peer: b.user_id })
  }
  const browser = await chromium.launch({
    executablePath: process.env.BROWSER_PATH,
    chromiumSandbox: !!process.env.BROWSER_PATH,
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 850 },
      colorScheme: 'dark',
    })
    page.setDefaultTimeout(20000)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    await page.addInitScript(
      (s) => {
        localStorage.setItem('heard.session', JSON.stringify(s))
        window.tasks = []
        new PerformanceObserver((list) =>
          window.tasks.push(...list.getEntries().map((e) => Math.round(e.duration))),
        ).observe({ type: 'longtask' })
      },
      { userId: a.user_id, deviceId: a.device_id, accessToken: a.access_token, homeserverUrl: hs },
    )
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message.slice(0, 150)))
    let requests = 0
    page.on('request', (r) => {
      if (
        r.url().startsWith(hs + '/_matrix/') &&
        r.url().includes('/messages?') &&
        r.method() === 'GET'
      )
        requests++
    })
    await page.goto(app + '/messages')
    await expect(page.locator('.conversation-row'))
      .toHaveCount(4, { timeout: 20000 })
      .catch(async (e) => {
        console.log((await page.locator('body').innerText()).slice(0, 400))
        throw e
      })
    const links = await page
      .locator('.conversation-row')
      .evaluateAll((els) => els.map((el) => el.getAttribute('href')))
    await page.waitForTimeout(1200)
    // Model rows after decryption in a fresh, disposable browser. No synthetic
    // transcript or private user messages are sent to an agent.
    await page.evaluate(
      ({ rooms, n }) => {
        const m = window.__heard.matrix
        for (const [i, { id, peer }] of rooms.entries()) {
          const room = m.getRoom(id),
            events = [],
            base = Date.now() - n * 1000 - 10000,
            common = { version: 1, epoch: 1, session: 'bench', startedAt: base }
          for (let j = 0; j <= n; j++) {
            const mirror = i % 2 === 1,
              commit = j === n
            if (!mirror && commit) continue
            const text =
              'Chat ' +
              i +
              ' item ' +
              j +
              ' **Summary** of the project.\n\n- Progress and feedback\n- A second point with some `code`.'
            const ts = base + j * 1000
            const ev = m.getEventMapper()({
              type: 'm.room.message',
              room_id: id,
              event_id: '$bench' + i + '_' + j,
              sender: peer,
              origin_server_ts: ts,
              content: { msgtype: 'm.text', body: text },
              unsigned: {},
            })
            let payload = { type: 'm.room.message', content: ev.getContent() }
            if (mirror) {
              const content = commit
                ? { ...common, commit: true, total: n }
                : {
                    ...common,
                    index: j,
                    rowId: 'r' + j,
                    role: 'assistant',
                    timestamp: ts,
                    text,
                    part: 0,
                    parts: 1,
                    sourceEventIds: [],
                  }
              payload = { type: 'au.heard.hermes.mirror', content }
            }
            ev.event.type = 'm.room.encrypted'
            ev.event.content = { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'x'.repeat(384) }
            ev.setClearData({
              clearEvent: payload,
              senderCurve25519Key: null,
              claimedEd25519Key: null,
              forwardingCurve25519KeyChain: [],
            })
            events.push(ev)
          }
          room
            .getLiveTimeline()
            .getEvents()
            .unshift(...events)
        }
      },
      { rooms, n },
    )
    const metrics = async () =>
      Object.fromEntries(
        (await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]),
      )
    const heap = async () => {
      await cdp.send('HeapProfiler.collectGarbage')
      const mem = await cdp.send('Runtime.getHeapUsage')
      return [
        Math.round((mem.usedSize / 1048576) * 10) / 10,
        (await cdp.send('Memory.getDOMCounters')).nodes,
      ]
    }
    const list = page.getByTestId('messages')
    async function sendMessage(draft, body) {
      await draft.evaluate((field, body) => {
        const list = document.querySelector('[data-testid="messages"]')
        field.addEventListener(
          'keydown',
          () => {
            const start = performance.now()
            window.sendTiming = {}
            const sample = () => {
              const ms = Math.round(performance.now() - start)
              if (!field.value) window.sendTiming.clear ??= ms
              if (list.textContent.includes(body)) window.sendTiming.echo ??= ms
              if (window.sendTiming.echo != null && !field.value && !field.readOnly) {
                window.sendTiming.ready = ms
              } else if (ms < 15000) requestAnimationFrame(sample)
            }
            requestAnimationFrame(sample)
          },
          { once: true, capture: true },
        )
      }, body)
      const sent = page.waitForResponse(
        (r) =>
          r.url().startsWith(hs + '/_matrix/') &&
          r.request().method() === 'PUT' &&
          r.url().includes('/send/m.room.encrypted/'),
      )
      await draft.press('Enter')
      expect((await sent).ok()).toBe(true)
      await page.waitForFunction(() => window.sendTiming?.ready != null, undefined, {
        timeout: 16000,
      })
      await expect(list.locator('.chat-message-row').filter({ hasText: body })).toHaveCount(1)
      return page.evaluate(() => window.sendTiming)
    }
    if (process.argv.includes('--soak') || process.argv.includes('--allocations')) {
      await soak({ browser, page, cdp, rooms, links, n, sendMessage, history: () => requests })
      expect(errors).toEqual([])
      return
    }
    console.log('room index, switch ms, draft ms, mounted rows, [heap MiB, DOM nodes]')
    console.log('start', await heap())
    const times = [],
      typing = [],
      typingCpu = []
    const startReq = requests
    for (const i of [0, 1, 2, 3, 0, 1, 2, 3]) {
      const link = links.find((l) => decodeURIComponent(l).includes(rooms[i].id))
      const row = page.locator('.conversation-row[href="' + link + '"]')
      const t = Date.now()
      await row.click()
      await expect(list.getByText('Chat ' + i + ' item ' + (n - 1) + ' ', { exact: false }).first())
        .toBeInViewport({ timeout: 15000 })
        .catch(async (e) => {
          console.log((await list.innerText()).slice(-300))
          throw e
        })
      times.push(Date.now() - t)
      const draft = page.getByPlaceholder('Message', { exact: true })
      await draft.focus()
      const prior = await metrics()
      const t2 = Date.now()
      await page.keyboard.type('hello')
      await draft.fill('')
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
      )
      typing.push(Date.now() - t2)
      typingCpu.push(Math.round(((await metrics()).TaskDuration - prior.TaskDuration) * 1000))
      console.log(
        i,
        times.at(-1),
        typing.at(-1),
        await list.locator('.chat-message-row').count(),
        await heap(),
      )
    }
    const start = await metrics()
    await page.waitForTimeout(3500)
    const end = await metrics()
    const median = (values) => {
      const ordered = [...values].sort((a, b) => a - b)
      return (ordered[3] + ordered[4]) / 2
    }
    console.log('median switch and draft ms', median(times), median(typing))
    console.log(
      'result',
      JSON.stringify({
        times,
        typing,
        typingCpu,
        requests: requests - startReq,
        idleMs: Math.round((end.TaskDuration - start.TaskDuration) * 1000),
        tasks: await page.evaluate(() => [window.tasks.length, Math.max(0, ...window.tasks)]),
      }),
    )
    const button = page.getByRole('button', { name: 'Load earlier messages' })
    if (await button.count()) await button.evaluate((el) => el.click())
    await page.waitForTimeout(600)
    console.log(
      'earlier',
      await list.locator('.chat-message-row').count(),
      requests - startReq,
      await list.evaluate((el) => el.scrollTop),
    )
    if (process.argv.includes('--sustained')) {
      const draft = page.getByPlaceholder('Message', { exact: true })
      await draft.focus()
      const sample = 'Quickly typing another line in a long agent chat. '.repeat(2)
      console.log('sustained start', await heap())
      for (let i = 0; i < 10; i++) {
        const body = sample + i
        const start = await metrics()
        await page.keyboard.type(body)
        await expect(draft).toHaveValue(body)
        await draft.fill('')
        const end = await metrics()
        console.log(
          'sustained keys, task ms, heap and nodes',
          body.length,
          Math.round((end.TaskDuration - start.TaskDuration) * 1000),
          await heap(),
        )
      }
    }
    if (process.argv.includes('--send')) {
      const draft = page.getByPlaceholder('Message', { exact: true })
      for (const i of [0, 1, 2, 3]) {
        const link = links.find((l) => decodeURIComponent(l).includes(rooms[i].id))
        await page.locator('.conversation-row[href="' + link + '"]').click()
        await expect(
          list.getByText('Chat ' + i + ' item ' + (n - 1) + ' ').first(),
        ).toBeInViewport()
        const body = 'Local send check ' + i
        await draft.fill(body)
        await sendMessage(draft, body)
        console.log('send ms', i, await page.evaluate(() => window.sendTiming), await heap())
      }
    }
    expect(errors).toEqual([])
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})

// Linux PSS counts shared pages proportionally across the isolated browser processes.
async function soak({ browser, page, cdp, rooms, links, n, sendMessage, history }) {
  const { readFile } = require('node:fs/promises')
  const root = await browser.newBrowserCDPSession()
  const list = page.getByTestId('messages')
  const draft = page.getByPlaceholder('Message', { exact: true })
  const initial = history()
  const latest = rooms.map((_, i) => 'Chat ' + i + ' item ' + (n - 1) + ' ')
  const start = Date.now()
  let sends = 0
  let switches = 0
  let puts = 0
  page.on('response', (r) => {
    if (
      r.url().startsWith(hs + '/_matrix/') &&
      r.request().method() === 'PUT' &&
      r.url().includes('/send/m.room.encrypted/')
    )
      puts++
  })
  console.log(
    'browser',
    browser.version(),
    'Brave',
    await page.evaluate(() => navigator.brave?.isBrave()),
  )
  async function sample(stage, gc = false) {
    if (gc) await cdp.send('HeapProfiler.collectGarbage')
    const usage = await cdp.send('Runtime.getHeapUsage')
    const dom = await cdp.send('Memory.getDOMCounters')
    const { processInfo } = await root.send('SystemInfo.getProcessInfo')
    let kb = 0
    for (const { id } of processInfo) {
      const values = await readFile('/proc/' + id + '/smaps_rollup', 'utf8')
      kb += Number(values.match(/^Pss:\s+(\d+)/m)[1])
    }
    console.log(
      'sample',
      JSON.stringify({
        stage,
        seconds: Math.round((Date.now() - start) / 1000),
        switches,
        sends,
        puts,
        extraGets: history() - initial,
        gc,
        heap: +(usage.usedSize / 1048576).toFixed(1),
        pss: +(kb / 1024).toFixed(1),
        ...dom,
        rows: await list.locator('.chat-message-row').count(),
      }),
    )
  }
  const allocations = process.argv.includes('--allocations')
  await sample('start')
  const total = allocations ? 24 : 248
  for (let step = 0; step < total; step++) {
    // Profile two eight-cycle blocks after warmup, separately from the timed run.
    if (allocations && (step === 8 || step === 16)) {
      await cdp.send('HeapProfiler.startSampling', {
        samplingInterval: 128 * 1024,
        includeObjectsCollectedByMajorGC: true,
        includeObjectsCollectedByMinorGC: true,
      })
    }
    const i = step % 4
    const link = links.find((l) => decodeURIComponent(l).includes(rooms[i].id))
    const t = Date.now()
    await page.locator('.conversation-row[href="' + link + '"]').click()
    await expect(list.getByText(latest[i]).first()).toBeInViewport()
    const switched = Date.now() - t
    switches++
    const body = 'Checking typing and sending in a long conversation. Message ' + step + '.'
    await draft.focus()
    const typeStart = Date.now()
    await page.keyboard.type(body)
    await expect(draft).toHaveValue(body)
    const typed = Date.now() - typeStart
    let timing
    const send = step < 8 ? step >= 4 : allocations ? step >= 16 : step >= 56 && step < 216
    if (send) {
      timing = await sendMessage(draft, body)
      sends++
      latest[i] = body
    } else await draft.fill('')
    console.log('cycle', JSON.stringify({ switches, i, switched, typed, ...timing }))
    if (allocations && (switches === 16 || switches === 24)) {
      const { profile } = await cdp.send('HeapProfiler.stopSampling')
      const bytes = profile.samples.reduce((sum, sample) => sum + sample.size, 0)
      console.log(
        'estimated allocated MiB per cycle',
        send ? 'with send' : 'without send',
        bytes / 1048576 / 8,
      )
    }
    if (!allocations && switches % 8 === 0) await sample('active')
  }
  if (!allocations) {
    for (const delay of [15, 45, 30]) {
      await page.waitForTimeout(delay * 1000)
      await sample('idle')
    }
    await sample('collected', true)
  }
  expect(puts).toBe(allocations ? 12 : 164)
  expect(history()).toBe(initial)
}
