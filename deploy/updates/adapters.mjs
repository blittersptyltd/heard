import { spawnSync } from 'node:child_process'
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  renameSync,
  cpSync,
  existsSync,
  statfsSync,
  mkdirSync,
  statSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import assert from 'node:assert/strict'
import { parseEnv } from 'node:util'
import { sha } from './feed.mjs'

export function run(bin, args, cwd, timeout = 1800000, env = process.env) {
  const r = spawnSync(bin, args, { cwd, timeout, env, encoding: 'utf8', maxBuffer: 16000000 })
  if (r.status !== 0) throw Error(bin + ' failed (' + (r.status ?? 'timeout') + ')')
  return r.stdout.trim()
}
export const read = (p) => JSON.parse(readFileSync(p))
export function save(path, value) {
  writeFileSync(path + '.new', JSON.stringify(value) + '\n', { mode: 0o600, flush: true })
  renameSync(path + '.new', path)
}
export function tree(root, web = true) {
  const result = []
  function visit(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const name = join(dir, entry.name)
      if (!web && (name === 'release.json' || name === 'apps/web/src')) continue
      if (entry.isDirectory()) visit(name)
      else {
        assert(entry.isFile(), 'Unexpected package entry')
        result.push(name + ' ' + sha(readFileSync(join(root, name))))
      }
    }
  }
  visit('')
  return sha(JSON.stringify(result.sort()))
}
export function inspectPackage(src) {
  const release = read(join(src, 'release.json'))
  assert(
    release.profile === null && /^[0-9a-f]{40}$/.test(release.revision),
    'Requires universal package',
  )
  const version = readFileSync(join(src, 'apps/web/src/lib/server-version.ts'), 'utf8').match(
    /serverVersion = '([\d.]+)'/,
  )[1]
  return { version, revision: release.revision, tree: tree(src) }
}
export function capacity(dir) {
  const { bsize, bavail } = statfsSync(dir)
  assert(bsize * bavail > 3 * 1024 ** 3, 'Requires 3 GiB of free space')
}
export async function health(origin, version, build) {
  const response = async (path) => {
    const r = await fetch(origin + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    })
    if (!r.ok) throw Error('Health check failed')
    return r
  }
  const live = await (await response('/api/version')).json()
  assert(
    live.serverVersion === version && (!build || live.build === build),
    'Unexpected running version',
  )
  assert((await (await response('/.well-known/matrix/client')).json())['m.homeserver'].base_url)
  await (await response('/home')).body?.cancel()
}

export function compose(c) {
  const {
    PROJECT: p,
    DOMAIN,
    PROFILE,
  } = parseEnv(readFileSync(join(c.state, 'instance.env'), 'utf8'))
  assert(/^heard-(local|vps)-[a-f0-9]{10}$/.test(p) && PROFILE === c.profile)
  assert(c.origin === (PROFILE === 'local' ? 'http://localhost:3000' : 'https://' + DOMAIN))
  const docker = (...args) => run('docker', args)
  const image = p + '-web'
  const compose = (dir, project, ...args) =>
    docker(
      'compose',
      '--project-name',
      project,
      '--env-file',
      join(c.state, 'compose.env'),
      '-f',
      join(dir, 'deploy/compose.single.yaml'),
      ...args,
    )
  function live() {
    return docker('inspect', '-f', '{{.Image}}', image + '-1')
  }
  function start(id) {
    docker('tag', id, image + ':latest')
    compose(
      c.src,
      p,
      'up',
      '-d',
      '--no-deps',
      '--no-build',
      '--pull',
      'never',
      '--force-recreate',
      'web',
    )
    assert.equal(live(), id)
  }
  return {
    live,
    async stage(next, work, current) {
      const tag = p + '-candidate'
      assert.equal(live(), current.id)
      assert.equal(docker('image', 'inspect', '-f', '{{.Id}}', image + ':latest'), current.id)
      docker('tag', current.id, p + '-rollback:' + current.revision)
      compose(next, tag, 'build', 'web')
      const id = docker('image', 'inspect', '-f', '{{.Id}}', tag + '-web:latest')
      assert.notEqual(id, current.id)
      assert.equal(
        statSync(c.src).dev,
        statSync(work).dev,
        'Work directory must be on the same volume',
      )
      mkdirSync(join(work, 'previous'))
      return id
    },
    switchTo(job) {
      for (const name of ['apps/web/src', 'release.json']) {
        const backup = join(job.work, 'previous', name)
        mkdirSync(dirname(backup), { recursive: true })
        renameSync(join(c.src, name), backup)
        renameSync(join(job.next, name), join(c.src, name))
      }
      start(job.target.id)
    },
    restore(job) {
      assert(
        [job.target.id, job.before.id].includes(live()),
        'Deployment changed outside the updater',
      )
      for (const name of ['apps/web/src', 'release.json']) {
        const backup = join(job.work, 'previous', name)
        if (!existsSync(backup)) continue
        const src = join(c.src, name)
        if (existsSync(src)) renameSync(src, join(job.next, name))
        renameSync(backup, src)
      }
      assert.equal(tree(c.src), job.before.tree)
      start(job.before.id)
    },
  }
}
export function stagedHostname(output) {
  const result = output.startsWith('{')
    ? JSON.parse(output).deployment
    : { url: output.split('\n').at(-1) }
  const address = new URL(result.url)
  assert(address.protocol === 'https:' && address.hostname.endsWith('.vercel.app'))
  return address.hostname
}
export function cloud(c) {
  assert(
    /^prj_[\w]+$/.test(c.project) && /^team_[\w]+$/.test(c.team) && /^[a-z0-9-]+$/.test(c.scope),
  )
  const env = { ...process.env, VERCEL_PROJECT_ID: c.project, VERCEL_ORG_ID: c.team }
  const vc = (args, cwd) => run('vercel', ['--scope', c.scope, ...args], cwd, 1800000, env)
  const api = (path) => JSON.parse(vc(['api', path, '--raw']))
  function deployment(name) {
    const d = api('/v13/deployments/' + name)
    assert(d.projectId === c.project && d.target === 'production' && d.readyState === 'READY')
    return d.id
  }
  const live = () => deployment(new URL(c.origin).hostname)
  function guard() {
    const p = api('/v9/projects/' + c.project)
    assert(
      p.accountId === c.team &&
        p.rootDirectory === 'apps/web' &&
        p.autoAssignCustomDomains === false,
      'Check production promotion guard',
    )
  }
  return {
    live,
    guard,
    async stage(next, work, current) {
      guard()
      assert.equal(live(), current.id)
      const build = join(work, 'build')
      cpSync(next, build, { recursive: true })
      cpSync(
        join(work, 'package.tar.gz'),
        join(build, 'apps/web/public/downloads/heard-server-universal-owner.tar.gz'),
      )
      const output = vc(['deploy', '--prod', '--skip-domain', '--yes', '--archive=tgz'], build)
      const hostname = stagedHostname(output)
      const id = deployment(hostname)
      assert.notEqual(id, current.id)
      const probe = JSON.parse(
        vc(
          ['curl', '/api/version', '--deployment', id, '--', '--silent', '--show-error', '--fail'],
          build,
        ),
      )
      assert(
        probe.build === id && probe.serverVersion === inspectPackage(next).version,
        'Wrong staged release',
      )
      assert.equal(live(), current.id)
      return id
    },
    switchTo(job) {
      guard()
      assert.equal(live(), job.before.id)
      vc(['promote', job.target.id, '--yes'])
    },
    restore(job) {
      const now = live()
      if (now === job.before.id) return
      assert.equal(now, job.target.id, 'External deployment detected')
      vc(['promote', job.before.id, '--yes'])
    },
  }
}
