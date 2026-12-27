#!/usr/bin/env node
// Dependency-free release entrypoint. Print only public metadata, never credentials.
import { spawnSync } from 'node:child_process'
import { createHash, createECDH, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, parseEnv } from 'node:util'

export const root = fileURLToPath(new URL('.', import.meta.url))
const json = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'))
export const profiles = ['hosted', 'vps', 'local']
export const release = existsSync(join(root, 'release.json')) ? json('release.json') : null
const fail = (message) => {
  throw new Error(message)
}
const secret = () => randomBytes(32).toString('hex')
const emit = (result) => console.log(JSON.stringify(result, null, 2))
const encode = (data) => Buffer.from(JSON.stringify(data)).toString('base64url')
function token(key) {
  const data = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ role: 'service_role' })
  return data + '.' + createHmac('sha256', key).update(data).digest('base64url')
}
export function domainName(value) {
  if (
    !value ||
    value.length > 246 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value) ||
    value.endsWith('.localhost')
  )
    fail('Supply --domain with a permanent lowercase DNS name, without a scheme, port or path.')
  return value
}
const load = (path) => parseEnv(readFileSync(path, 'utf8'))
function prepare(dir, profile, domain, database) {
  // Never refresh or merge keys on a second run.
  if (existsSync(dir)) fail('State already exists. Use check or start with the original directory.')
  mkdirSync(dir, { mode: 0o700 })
  const save = (name, values) =>
    writeFileSync(
      join(dir, name),
      Object.entries(values)
        .map(([k, v]) => k + '=' + v + '\n')
        .join(''),
      { mode: 0o600, flag: 'wx' },
    )
  const local = profile === 'local'
  const app = local ? 'http://localhost:3000' : 'https://' + domain
  const matrix = local ? 'http://localhost:6167' : 'https://matrix.' + domain
  const vapid = createECDH('prime256v1')
  const publicKey = vapid.generateKeys().toString('base64url')
  const web = {
    HOMESERVER_REGISTRATION_TOKEN: secret(),
    HOMESERVER_SERVICE_USER: '@service:' + domain,
    HOMESERVER_SERVICE_PASSWORD: secret(),
    AUTH_GATEWAY_KEY: secret(),
    AUTH_SECURITY_ENABLED: 'true',
    ACCOUNT_SECURITY_APP_URL: app,
    APP_ENCRYPTION_KEY: secret(),
    IP_HASH_SALT: secret(),
    CRON_SECRET: secret(),
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: Buffer.from(
      vapid.getPrivateKey().toString('hex').padStart(64, '0'),
      'hex',
    ).toString('base64url'),
    VAPID_SUBJECT: 'mailto:operator@' + domain,
    PUSH_GATEWAY_URL: app + '/api/push/_matrix/push/v1/notify',
    OPERATOR_ACCESS_MODE: 'local-owner',
  }
  const image = 'ghcr.io/matrix-construct/tuwunel:v2.1.0'
  const identity = {
    PROFILE: profile,
    DOMAIN: domain,
    PROJECT: 'heard-' + profile + '-' + randomBytes(5).toString('hex'),
  }
  if (profile === 'hosted') {
    save('vercel.env', {
      ...web,
      NEXT_PUBLIC_SERVER_NAME: domain,
      NEXT_PUBLIC_HOMESERVER_URL: matrix,
      HOMESERVER_URL: matrix,
      SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      NEXT_PUBLIC_SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
      ...database,
    })
    save('gateway.env', {
      AUTH_GATEWAY_KEY: web.AUTH_GATEWAY_KEY,
      HEARD_AUTH_URL: app + '/api/auth',
      MATRIX_UPSTREAM: 'http://matrix.railway.internal:8008',
      PORT: 8008,
    })
    save('matrix.env', {
      TUWUNEL_SERVER_NAME: domain,
      TUWUNEL_DATABASE_PATH: '/var/lib/tuwunel',
      TUWUNEL_PORT: 8008,
      TUWUNEL_ADDRESS: '::',
      TUWUNEL_ALLOW_REGISTRATION: true,
      TUWUNEL_ALLOW_GUEST_REGISTRATION: false,
      TUWUNEL_ALLOW_FEDERATION: false,
      TUWUNEL_REGISTRATION_TOKEN: web.HOMESERVER_REGISTRATION_TOKEN,
      TUWUNEL_WELL_KNOWN__CLIENT: matrix,
      TUWUNEL_MAX_REQUEST_SIZE: 25165824,
    })
  } else {
    const key = secret()
    save('web.env', { ...web, HEARD_POSTGREST_TOKEN: token(key) })
    save('compose.env', {
      HEARD_DOMAIN: domain,
      HEARD_ENV_FILE: join(dir, 'web.env'),
      HEARD_LOCAL_ONLY: local ? 1 : 0,
      HEARD_MATRIX_URL: matrix,
      HEARD_WEB_URL: app,
      HEARD_PROXY_FILE: local ? 'Caddyfile.local' : 'Caddyfile',
      HEARD_WEB_BIND: local ? '127.0.0.1:3000:3000' : '80:80',
      HEARD_SECOND_BIND: local ? '127.0.0.1:6167:6167' : '443:443',
      TUWUNEL_IMAGE: image,
      POSTGRES_PASSWORD: secret(),
      REST_PASSWORD: secret(),
      HEARD_LIVE_PASSWORD: secret(),
      REST_SIGNING_KEY: key,
      NEXT_PUBLIC_VAPID_PUBLIC_KEY: publicKey,
      HOMESERVER_REGISTRATION_TOKEN: web.HOMESERVER_REGISTRATION_TOKEN,
      AUTH_GATEWAY_KEY: web.AUTH_GATEWAY_KEY,
      CRON_SECRET: web.CRON_SECRET,
    })
  }
  save('first-run.env', { ADMIN_PASSWORD: secret(), INVITE: randomUUID() })
  save('instance.env', identity)
}

function compose(dir, project, args, options = {}) {
  // Allow only normal Docker connection settings and the explicit env file to
  // influence this instance. Do not inherit a hosted account's settings.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) =>
      /^(PATH|HOME|DOCKER_.*|XDG_RUNTIME_DIR|SSH_AUTH_SOCK|USER|TMPDIR)$/.test(k),
    ),
  )
  const result = spawnSync(
    'docker',
    [
      'compose',
      '--project-name',
      project,
      '--env-file',
      join(dir, 'compose.env'),
      '-f',
      'deploy/compose.single.yaml',
      ...args,
    ],
    {
      cwd: root,
      env: { ...env, ...options.env },
      input: options.input,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: options.build ? ['ignore', 'ignore', 'inherit'] : 'pipe',
    },
  )
  if (result.status !== 0)
    fail(
      'Docker Compose ' +
        args[0] +
        ' failed. Check Docker, instance configuration and service health. Private output suppressed.',
    )
  return result.stdout
}

// Never return the URL through JSON, logs or the installation summary.
export function setupLink(opts) {
  if (!process.stdout.isTTY) fail('Use a private interactive terminal for the setup link.')
  const { profile, state } = opts
  const { domain } = serverCommand('check', opts)
  const hosted = profile === 'hosted'
  const env = load(join(state, hosted ? 'vercel.env' : 'web.env'))
  if (env.OPERATOR_ACCESS_MODE !== 'local-owner') fail('Local owner access is not enabled.')
  const value = secret()
  const digest = createHash('sha256').update(value).digest('hex')
  const sql = "select heard_admin.arm_setup('" + digest + "');\n"
  if (hosted) {
    console.log(
      'Run this one-time SQL in the dedicated database as its operator. Continue only if it returns true.',
    )
    console.log(sql)
  } else {
    if (!existsSync(join(state, 'initialized'))) fail('Finish starting the server first.')
    const result = compose(
      state,
      instance(state).PROJECT,
      ['exec', '-T', 'db', 'psql', '-XAtq', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
      { input: sql },
    )
    if (result.trim() !== 't') fail('Owner setup is closed. Sign in at /server-admin.')
  }
  const origin = profile === 'local' ? 'http://localhost:3000' : 'https://' + domainName(domain)
  console.log('Private owner link · expires in 30 minutes · replaces any previous link')
  console.log(origin + '/server-admin/setup#' + value)
}

function start(dir, run) {
  run(['build', 'web', 'gateway'], { build: true })
  run(['up', '-d', '--wait', 'web'])
  if (!existsSync(join(dir, 'initialized'))) {
    const { ADMIN_PASSWORD, INVITE } = load(join(dir, 'first-run.env'))
    const { HOMESERVER_SERVICE_PASSWORD } = load(join(dir, 'web.env'))
    if (!/^[a-f0-9-]{36}$/.test(INVITE)) fail('Invalid initial invite')
    run([
      'exec',
      '-T',
      'web',
      'node',
      '-e',
      `
      (async()=>{for(let i=0;i<60;i++){
        try{if((await fetch('http://matrix:8008/_matrix/client/versions',{signal:AbortSignal.timeout(2000)})).ok)return}catch{}
        await new Promise(r=>setTimeout(r,1000))
      } process.exit(1)})()`,
    ])
    for (const [user, password] of [
      ['admin', ADMIN_PASSWORD],
      ['service', HOMESERVER_SERVICE_PASSWORD],
    ]) {
      run(
        [
          'exec',
          '-T',
          '-e',
          'HEARD_PASSWORD',
          'web',
          'sh',
          '-c',
          'export HEARD_HOMESERVER_URL=http://matrix:8008 HEARD_REGISTRATION_TOKEN="$HOMESERVER_REGISTRATION_TOKEN"; exec node --experimental-strip-types --input-type=module-typescript - "$1"',
          'sh',
          user,
        ],
        {
          input: readFileSync(join(root, 'apps/homeserver/scripts/register.ts')),
          env: { HEARD_PASSWORD: password },
        },
      )
    }
    run(['exec', '-T', 'db', 'psql', '-X', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
      input:
        "insert into public.invites(code,uses_left,expires_at) values ('" +
        INVITE +
        "',1,now()+interval '1 day') on conflict do nothing;\n",
    })
    writeFileSync(join(dir, 'initialized'), 'ok\n', { mode: 0o600, flag: 'wx' })
  }
  run(['up', '-d', '--wait'])
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { profile: { type: 'string' }, domain: { type: 'string' }, state: { type: 'string' } },
  })
  const command = positionals[0] ?? 'plan'
  if (positionals.length > 1) fail('Expected one command')
  const result = serverCommand(command, values)
  emit(result)
  if (result.configured === false) process.exitCode = 1
}

export function statePath(state) {
  if (!state || !isAbsolute(state) || !/^[\w./-]+$/.test(state))
    fail('Set --state to an absolute private directory without spaces outside the release.')
  const dir = resolve(state)
  if (!existsSync(join(dir, '..'))) fail('Choose a state directory with an existing parent.')
  if (
    (dir + sep).startsWith(root) ||
    dir === '/' ||
    resolve(realpathSync(join(dir, '..')), dir.split(sep).at(-1)) !== dir
  )
    fail('Choose an external state path with an existing real parent directory.')
  return dir
}

export function instance(dir) {
  if (!existsSync(join(dir, 'instance.env')))
    fail('No Heard instance found in this directory. Run heard install first.')
  const stat = statSync(dir)
  if (realpathSync(dir) !== dir || stat.mode & 0o077 || stat.uid !== process.getuid?.())
    fail('Use the original private directory with permissions 0700.')
  const { PROFILE, DOMAIN, PROJECT } = load(join(dir, 'instance.env'))
  if (
    !profiles.includes(PROFILE) ||
    !new RegExp('^heard-' + PROFILE + '-[a-f0-9]{10}$').test(PROJECT)
  )
    fail('Invalid instance identity.')
  if (PROFILE !== 'local') domainName(DOMAIN)
  else if (DOMAIN !== 'localhost') fail('Invalid instance domain.')
  return { PROFILE, DOMAIN, PROJECT }
}

export const databaseFields = [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
]
export function databaseProblems(env) {
  const missing = databaseFields.filter((k) => !env[k])
  const invalid = []
  if (env.SUPABASE_URL) {
    try {
      const url = new URL(env.SUPABASE_URL)
      if (url.protocol !== 'https:' || url.origin !== env.SUPABASE_URL.replace(/\/$/, ''))
        throw Error()
    } catch {
      invalid.push('SUPABASE_URL')
    }
  }
  if (env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_URL !== env.NEXT_PUBLIC_SUPABASE_URL)
    invalid.push('NEXT_PUBLIC_SUPABASE_URL')
  const privateKey = env.SUPABASE_SERVICE_ROLE_KEY,
    publicKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (privateKey && (privateKey.length < 20 || privateKey.startsWith('sb_publishable_')))
    invalid.push('SUPABASE_SERVICE_ROLE_KEY')
  if (
    publicKey &&
    (publicKey === privateKey || publicKey.startsWith('sb_secret_') || publicKey.length < 20)
  )
    invalid.push('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')
  return { missing, invalid, configured: !missing.length && !invalid.length }
}

export function serverCommand(command, values) {
  const profile = values.profile ?? release?.profile
  if (!profile && command === 'plan')
    return profiles.map((p) => json('deploy/profiles/' + p + '.json'))
  if (!profiles.includes(profile) || (release?.profile && release.profile !== profile))
    fail('Choose the matching hosted, vps or local package.')
  const info = json('deploy/profiles/' + profile + '.json')
  if (!info.commands.includes(command))
    fail('Unsupported command. Run plan for available commands.')
  const meta = { profile, revision: release?.revision ?? 'checkout' }
  if (command === 'plan') return { ...meta, ...info }
  const dir = statePath(values.state)
  if (profile === 'local' && values.domain) fail('Local installs use localhost only.')
  if (command === 'prepare') {
    const domain = profile === 'local' ? 'localhost' : domainName(values.domain)
    prepare(dir, profile, domain, values.database)
    return { ...meta, domain, prepared: true, next: 'check' }
  }
  const { PROFILE, DOMAIN, PROJECT } = instance(dir)
  if (profile !== PROFILE || (values.domain && DOMAIN !== values.domain))
    fail('Instance profile or domain mismatch.')
  if (profile === 'hosted') {
    const env = load(join(dir, 'vercel.env'))
    return { ...meta, domain: DOMAIN, ...databaseProblems(env), deployment: 'provider handoff' }
  }
  const env = load(join(dir, 'compose.env'))
  const local = profile === 'local'
  if (
    env.HEARD_DOMAIN !== DOMAIN ||
    env.HEARD_WEB_URL !== (local ? 'http://localhost:3000' : 'https://' + DOMAIN) ||
    env.HEARD_MATRIX_URL !== (local ? 'http://localhost:6167' : 'https://matrix.' + DOMAIN) ||
    env.HEARD_ENV_FILE !== join(dir, 'web.env') ||
    env.HEARD_LOCAL_ONLY !== (local ? '1' : '0') ||
    env.HEARD_WEB_BIND !== (local ? '127.0.0.1:3000:3000' : '80:80') ||
    env.HEARD_SECOND_BIND !== (local ? '127.0.0.1:6167:6167' : '443:443') ||
    env.HEARD_PROXY_FILE !== (local ? 'Caddyfile.local' : 'Caddyfile')
  )
    fail('Unexpected instance routing. Check the original state directory.')
  const run = (args, opts) => compose(dir, PROJECT, args, opts)
  run(['config', '--quiet'])
  if (command === 'start') start(dir, run)
  if (command === 'stop') run(['stop'])
  const services =
    command === 'check'
      ? undefined
      : run(['ps', '--services', '--status', 'running']).trim().split('\n').filter(Boolean)
  return { ...meta, command, domain: DOMAIN, web: env.HEARD_WEB_URL, services, ok: true }
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  try {
    main()
  } catch (error) {
    console.error(JSON.stringify({ error: error.message }))
    process.exitCode = 1
  }
