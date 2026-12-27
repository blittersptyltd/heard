// Exercise the actual archives without inheriting operator configuration.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseEnv } from 'node:util'

const out = resolve(process.argv[2])
const smoke = process.argv.includes('--smoke')
const tmp = mkdtempSync(join(tmpdir(), 'heard-test-'))
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) =>
    /^(PATH|HOME|DOCKER_.*|XDG_RUNTIME_DIR|SSH_AUTH_SOCK|USER|TMPDIR)$/.test(k),
  ),
)
function run(cwd, bin, args, expected = 0) {
  const result = spawnSync(bin, args, { cwd, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  // Docker config output and error objects can include secrets.
  if (result.error) throw Error(bin + ' could not start (' + result.error.code + ')')
  if (result.status !== expected)
    throw Error(
      bin +
        ' ' +
        args.slice(0, 2).join(' ') +
        ' returned ' +
        result.status +
        ' expected ' +
        expected,
    )
  return result.stdout
}
const app = 'http://localhost:3000'
const gateway = 'http://localhost:6167'
async function ready() {
  for (let i = 0; i < 40; i++) {
    try {
      const discovery = await fetch(app + '/.well-known/matrix/client', {
        signal: AbortSignal.timeout(2000),
      })
      const versions = await fetch(gateway + '/_matrix/client/versions', {
        signal: AbortSignal.timeout(2000),
      })
      if (
        (await discovery.json())['m.homeserver'].base_url === gateway &&
        (await versions.json()).versions.length
      )
        return
    } catch {}
    await sleep(1000)
  }
  throw Error('Matrix discovery or gateway unavailable')
}
async function post(path, data) {
  return fetch(app + '/api/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(30000),
  })
}
async function verify(profile) {
  const target = join(tmp, profile)
  mkdirSync(target)
  const files = readdirSync(out).filter(
    (n) => n.startsWith('heard-server-' + profile + '-') && n.endsWith('.tar.gz'),
  )
  assert.equal(files.length, 1)
  const archive = join(out, files[0])
  const paths = run(out, 'tar', ['-tzf', archive]).trim().split('\n')
  assert(
    paths.every(
      (p) =>
        p.startsWith('heard-server/') &&
        !/(^|\/)(\.env.*|\.git|node_modules|seed.sql|.*\.pem|.*\.test\.tsx?)$/.test(p),
    ),
  )
  run(out, 'tar', ['-xzf', archive, '-C', target])
  const cwd = join(target, 'heard-server')
  const state = join(target, 'private')
  const cli = (args, status) => run(cwd, process.execPath, ['heard-server.mjs', ...args], status)
  const command = (args, status = 0) => JSON.parse(run(cwd, './heard', [...args, '--json'], status))
  const plans = command(['plan']).plans
  if (profile === 'universal') {
    assert.deepEqual(
      plans.map((p) => p.profile),
      ['hosted', 'vps', 'local'],
    )
    for (const plan of plans) assert(existsSync(join(cwd, plan.guide)))
    const tests = resolve('scripts/test-heard-cli.mjs')
    console.log(run(cwd, process.execPath, [tests]))
    if (smoke) await smokeTest(cwd, state, command)
    console.log('universal passed')
    return
  }
  assert.deepEqual(
    plans.map((p) => p.profile),
    [profile],
  )
  command(['install', '--dry-run', profile === 'local' ? '--vps' : '--local'], 1)
  const info = JSON.parse(cli(['plan']))
  assert.equal(info.profile, profile)
  assert(files[0].endsWith(info.revision.slice(0, 12) + '.tar.gz'))
  assert(existsSync(join(cwd, info.guide)))
  cli(['plan', '--profile', profile === 'local' ? 'vps' : 'local'], 1)
  const local = profile === 'local'
  const args = ['--state', state]
  cli(['prepare', ...args, '--domain', 'https://bad/path'], 1)
  const prepare = ['prepare', ...args, ...(local ? [] : ['--domain', 'example.org'])]
  const output = cli(prepare)
  cli(prepare, 1)
  const load = (name) => parseEnv(readFileSync(join(state, name), 'utf8'))
  assert.equal(statSync(state).mode & 0o777, 0o700)
  for (const file of readdirSync(state))
    assert.equal(statSync(join(state, file)).mode & 0o777, 0o600)
  const { INVITE, ADMIN_PASSWORD } = load('first-run.env')
  assert(!output.includes(INVITE) && !output.includes(ADMIN_PASSWORD))
  if (profile === 'hosted') {
    const missing = JSON.parse(cli(['check', ...args], 1)).missing
    assert.equal(missing.length, 4)
    const web = load('vercel.env')
    assert(web.AUTH_GATEWAY_KEY === load('gateway.env').AUTH_GATEWAY_KEY)
    assert(web.HOMESERVER_REGISTRATION_TOKEN === load('matrix.env').TUWUNEL_REGISTRATION_TOKEN)
    for (const key of missing)
      web[key] = key.endsWith('URL') ? 'https://db.example.org' : randomUUID()
    writeFileSync(
      join(state, 'vercel.env'),
      Object.entries(web)
        .map(([k, v]) => k + '=' + v)
        .join('\n'),
    )
    assert(JSON.parse(cli(['check', ...args])).configured)
    cli(['start', ...args], 1)
  } else {
    assert(JSON.parse(cli(['check', ...args])).ok)
    const project = load('instance.env').PROJECT
    assert.match(project, new RegExp('^heard-' + profile + '-[a-f0-9]{10}$'))
    const compose = (...cmd) =>
      run(cwd, 'docker', [
        'compose',
        '--project-name',
        project,
        '--env-file',
        join(state, 'compose.env'),
        '-f',
        'deploy/compose.single.yaml',
        ...cmd,
      ])
    const config = JSON.parse(compose('config', '--format', 'json'))
    const { services } = config
    assert.equal(Object.keys(services).length, 7)
    for (const [name, s] of Object.entries(services)) if (name !== 'proxy') assert(!s.ports?.length)
    assert.deepEqual(
      services.proxy.ports.map((p) => Number(p.published)).sort((a, b) => a - b),
      local ? [3000, 6167] : [80, 443],
    )
    if (local) assert(services.proxy.ports.every((p) => p.host_ip === '127.0.0.1'))
    assert(config.networks.data.internal)
    assert.equal(services.web.environment.HEARD_LOCAL_ONLY, local ? '1' : '0')
    assert.equal(services.web.environment.OPERATOR_ACCESS_MODE, 'local-owner')
    assert(!services.web.environment.SUPABASE_URL)
    for (const service of Object.values(services))
      for (const mount of service.volumes ?? [])
        if (mount.type === 'bind') assert(existsSync(mount.source))
    if (smoke && !local) {
      run(cwd, 'docker', [
        'run',
        '--rm',
        '--network',
        'none',
        '-v',
        join(cwd, 'deploy/Caddyfile') + ':/etc/caddy/Caddyfile:ro',
        '-e',
        'HEARD_DOMAIN=example.org',
        'caddy:2-alpine',
        'caddy',
        'validate',
        '--config',
        '/etc/caddy/Caddyfile',
      ])
    }
  }
  console.log(profile + ' passed')
}
async function smokeTest(cwd, state, command) {
  const call = (cmd, ...flags) => command([cmd, ...flags, '--state', state])
  const load = (name) => parseEnv(readFileSync(join(state, name), 'utf8'))
  console.log('Installing a fresh local instance with the universal CLI')
  try {
    const installed = call('install', '--local', '--yes')
    assert.equal(installed.services.length, 7)
    assert.equal(installed.stage, 'running')
    assert(call('doctor').checks.engine)
    assert(call('verify').ok)
    await ready()
    const user = { username: 'testperson', password: randomUUID() }
    const signup = { inviteCode: load('first-run.env').INVITE, ...user }
    assert.equal((await post('signup', signup)).status, 201)
    assert.equal((await post('signup', signup)).status, 403)
    console.log('Discovery, signup and invitation checks passed')
    call('stop')
    assert.equal(call('status').services.length, 0)
    call('start')
    await ready()
    assert.equal((await post('auth', { action: 'login', ...user })).status, 200)
    console.log('Login after restart passed')
  } finally {
    if (existsSync(join(state, 'instance.env'))) {
      const project = load('instance.env').PROJECT
      assert.match(project, /^heard-local-[a-f0-9]{10}$/)
      run(cwd, 'docker', [
        'compose',
        '--project-name',
        project,
        '--env-file',
        join(state, 'compose.env'),
        '-f',
        'deploy/compose.single.yaml',
        'down',
        '-v',
        '--rmi',
        'local',
      ])
    }
  }
}
try {
  run(out, 'sha256sum', ['-c', 'SHA256SUMS'])
  for (const profile of ['hosted', 'vps', 'local', 'universal']) await verify(profile)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
