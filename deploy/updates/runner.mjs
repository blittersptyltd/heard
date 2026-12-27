import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  statSync,
  realpathSync,
} from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { parseArgs } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import { assets, check, download, sha } from './feed.mjs'
import {
  capacity,
  cloud,
  compose,
  health,
  inspectPackage,
  read,
  run,
  save,
  tree,
} from './adapters.mjs'

export async function confirmHealthy(adapter, c, release) {
  for (let i = 0; i < 24; i++) {
    try {
      await health(c.origin, release.version, c.profile === 'hosted' ? release.id : null)
      assert.equal(adapter.live(), release.id)
      return
    } catch {
      await sleep(2000)
    }
  }
  throw Error('Health checks failed')
}
export async function transition(adapter, job, verify, checkpoint) {
  checkpoint('switching')
  try {
    adapter.switchTo(job)
    await verify(job.target)
  } catch {
    checkpoint('recovering')
    adapter.restore(job)
    await verify(job.before)
    return 'recovered'
  }
  return 'verified'
}
export function approve(request, m) {
  assert(
    request.action === 'update' &&
      m &&
      request.version === m.version &&
      request.digest === m.digest &&
      Date.parse(request.at) > Date.now() - 900000 &&
      Date.parse(request.at) <= Date.now() + 60000,
    'Stale approval',
  )
}
function adapterFor(c) {
  assert(
    ['local', 'hosted', 'vps'].includes(c.profile) && ['stable', 'preview'].includes(c.channel),
  )
  assert(
    c.origin === new URL(c.origin).origin &&
      (c.origin.startsWith('https://') || c.origin === 'http://localhost:3000'),
  )
  return c.profile === 'hosted' ? cloud(c) : compose(c)
}
export async function main(args) {
  process.umask(0o077)
  const { positionals, values: o } = parseArgs({
    allowPositionals: true,
    args,
    options: {
      dir: { type: 'string' },
      state: { type: 'string' },
      src: { type: 'string' },
      origin: { type: 'string' },
      profile: { type: 'string' },
      team: { type: 'string' },
      scope: { type: 'string' },
      project: { type: 'string' },
      channel: { type: 'string', default: 'stable' },
      digest: { type: 'string' },
      yes: { type: 'boolean' },
      json: { type: 'boolean' },
    },
  })
  const [op] = positionals
  assert(
    positionals.length === 1 && isAbsolute(o.dir),
    'Usage: ./heard update init|status|check|plan|once|apply|rollback --dir /private/path',
  )
  const path = join(o.dir, 'runner.json')
  if (op === 'init') {
    const { src, origin, state, profile, team, scope, project, channel } = o
    assert(isAbsolute(src) && !existsSync(o.dir) && !o.dir.startsWith(realpathSync(src) + '/'))
    const c = { src, origin, state, profile, team, scope, project, channel }
    const adapter = adapterFor(c)
    adapter.guard?.()
    const current = { ...inspectPackage(src), id: adapter.live(), src }
    await health(origin, current.version, profile === 'hosted' ? current.id : null)
    mkdirSync(o.dir, { mode: 0o700 })
    const token = randomBytes(32).toString('hex')
    save(path, { config: c, current, token, phase: 'idle' })
    return { version: current.version, runnerHash: sha(token) }
  }
  assert.equal(statSync(o.dir).mode & 0o077, 0, 'Private directory required')
  const s = read(path)
  const c = s.config,
    adapter = adapterFor(c)
  const persist = () => save(path, s)
  const report = () => ({
    installed: s.current.version,
    channel: c.channel,
    phase: s.phase,
    checked: s.checked ?? null,
    offer: s.offer
      ? {
          version: s.offer.version,
          digest: s.offer.digest,
          summary: s.offer.summary,
          expires: s.offer.expires,
        }
      : null,
  })
  if (op === 'status') return { ...report(), revision: s.current.revision, id: s.current.id }
  async function sync(completed) {
    const r = await fetch(c.origin + '/api/operator/updates', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: { 'content-type': 'application/json', 'x-heard-runner': s.token },
      body: JSON.stringify({ report: report(), completed }),
    })
    if (!r.ok) throw Error('Update service HTTP ' + r.status)
    return (await r.json()).request
  }
  const verify = (r) => confirmHealthy(adapter, c, r)
  const notify = async () => {
    persist()
    await sync(s.completed)
  }
  async function recover(job) {
    s.phase = 'blocked'
    persist()
    adapter.restore(job)
    await verify(job.before)
    s.current = job.before
    s.phase = 'recovered'
    s.job = null
    s.offer = null
    s.rollback = null
    s.completed = job.id
    await notify()
  }
  if (s.job) {
    if (s.job.step === 'building') {
      s.phase = 'failed'
      s.completed = s.job.id
      s.job = null
      s.offer = null
      await notify()
    } else await recover(s.job)
    return report()
  }
  if (op === 'rollback') {
    assert(
      o.yes && s.rollback && s.rollback.target.id === s.current.id,
      'No matching rollback or missing --yes',
    )
    assert.equal(tree(s.current.src), s.current.tree)
    s.job = { ...s.rollback, step: 'recovering' }
    await recover(s.job)
    return report()
  }
  assert(['check', 'plan', 'apply', 'once'].includes(op))
  const req = op === 'once' ? await sync(s.completed) : null
  if (!req && op === 'once' && Date.now() < s.nextCheck) return report()
  let m
  try {
    m = await check(c, s.current)
    if (m) {
      capacity(o.dir)
      assert.equal(tree(s.current.src), s.current.tree, 'Local changes detected')
      adapter.guard?.()
      assert.equal(adapter.live(), s.current.id, 'Unexpected deployment')
      await health(c.origin, s.current.version, c.profile === 'hosted' ? s.current.id : null)
    }
    s.checked = new Date().toISOString()
    s.nextCheck = Date.now() + 43200000 + Math.random() * 1800000
    s.phase = 'idle'
    s.offer = m
  } catch (e) {
    s.phase = 'unavailable'
    s.offer = null
    s.completed = req?.id
    s.nextCheck = Date.now() + 900000
    await notify()
    throw e
  }
  const request =
    op === 'apply' && o.yes
      ? { action: 'update', version: m?.version, digest: o.digest, at: new Date().toISOString() }
      : req
  if (op === 'apply') assert(o.yes && o.digest, 'Pass --yes and --digest from plan')
  if (!request || request.action === 'check') {
    s.completed = req?.id
    await notify()
    return report()
  }
  try {
    approve(request, m)
  } catch (e) {
    s.completed = req?.id
    s.phase = 'blocked'
    s.offer = null
    await notify()
    throw e
  }
  const work = mkdtempSync(join(o.dir, 'stage-')),
    next = join(work, 'heard-server')
  const job = { step: 'building', before: s.current, id: req?.id, work, next }
  s.job = job
  s.phase = 'building'
  s.offer = null
  await notify()
  try {
    const bytes = await download(
      assets(m.version) + 'heard-server-universal-' + m.revision.slice(0, 12) + '.tar.gz',
      128 * 1024 * 1024,
    )
    assert.equal(sha(bytes), m.digest, 'Package checksum failed')
    writeFileSync(join(work, 'package.tar.gz'), bytes)
    run('tar', ['--no-same-owner', '-xzf', 'package.tar.gz'], work)
    const target = inspectPackage(next)
    assert(target.revision === m.revision && target.version === m.version)
    assert.equal(
      tree(next, false),
      tree(job.before.src, false),
      'Changes beyond web source require a separate upgrade',
    )
    const id = await adapter.stage(next, work, job.before)
    job.target = { ...target, id, src: c.profile === 'hosted' ? next : c.src, digest: m.digest }
    assert.equal(tree(job.before.src), job.before.tree)
    assert.equal(adapter.live(), job.before.id)
    // Withdrawals and replacement packages invalidate even previously queued approvals.
    const fresh = await check(c, job.before)
    assert(fresh?.digest === m.digest && fresh?.revision === m.revision)
    s.phase = 'switching'
    await notify()
    const result = await transition(adapter, job, verify, (step) => {
      job.step = step
      persist()
    })
    if (result === 'verified') {
      s.current = job.target
      s.rollback = job
    } else s.rollback = null
    s.phase = result
  } catch (e) {
    s.phase = job.step === 'building' ? 'failed' : 'blocked'
    if (s.phase === 'failed') {
      s.job = null
      s.completed = req?.id
    }
    await notify()
    throw e
  }
  s.job = null
  s.completed = req?.id
  await notify()
  return report()
}
