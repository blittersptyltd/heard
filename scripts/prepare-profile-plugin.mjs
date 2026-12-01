// Runs in a fresh hosted build before Turbo calculates its inputs.
// Self-hosted source builds can install their extension before invoking the build.
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

const repo = process.env.HEARD_PROFILE_PLUGIN_REPOSITORY
const revision = process.env.HEARD_PROFILE_PLUGIN_REVISION
const deployKey = process.env.HEARD_PROFILE_PLUGIN_DEPLOY_KEY
if (!repo && !revision && !deployKey) process.exit(0)
if (
  !repo ||
  !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
  !revision ||
  !/^[0-9a-f]{40}$/.test(revision) ||
  !deployKey
)
  throw new Error(
    'Configure the private profile plugin repository, exact commit and read-only deploy key together.',
  )

const temp = mkdtempSync('/tmp/heard-profile-plugin-')
try {
  const key = join(temp, 'identity')
  writeFileSync(key, deployKey.trimEnd() + '\n', { mode: 0o600 })
  chmodSync(key, 0o600)
  const known = join(temp, 'known_hosts')
  // GitHub publishes this Ed25519 host key at https://api.github.com/meta.
  writeFileSync(
    known,
    '[ssh.github.com]:443 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n',
  )
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: temp,
      env: {
        PATH: process.env.PATH,
        HOME: temp,
        GIT_TERMINAL_PROMPT: '0',
        GIT_SSH_COMMAND: `ssh -F /dev/null -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${known} -i ${key}`,
      },
      encoding: 'utf8',
    })
  git('init', '--quiet')
  git(
    'fetch',
    '--quiet',
    '--no-tags',
    '--depth=1',
    `ssh://git@ssh.github.com:443/${repo}.git`,
    revision,
  )
  if (git('rev-parse', 'FETCH_HEAD').trim() !== revision)
    throw new Error('Unexpected profile plugin revision')
  git('checkout', '--quiet', '--detach', 'FETCH_HEAD')
  rmSync(key)
  const root = join(import.meta.dirname, '..')
  function install(relative) {
    const src = join(temp, 'extension', relative)
    for (const entry of readdirSync(src, { withFileTypes: true })) {
      const path = join(relative, entry.name)
      if (entry.isDirectory()) {
        install(path)
        continue
      }
      if (!entry.isFile()) throw new Error('Unsupported plugin entry: ' + path)
      const dest = join(root, path)
      const source = join(temp, 'extension', path)
      if (
        existsSync(dest) &&
        path !== 'apps/web/src/plugins/installed-profile.ts' &&
        !readFileSync(dest).equals(readFileSync(source))
      )
        throw new Error('Profile plugin file conflicts with Heard: ' + path)
      mkdirSync(dirname(dest), { recursive: true })
      copyFileSync(source, dest)
    }
  }
  install('apps/web/src')
  install('apps/web/public')
  console.log('Installed profile plugin revision ' + revision)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
