import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { main } from './runner.mjs'

const args = process.argv.slice(2)
const dir = args[args.indexOf('--dir') + 1]
if (args[0] !== 'init' && args[0] !== 'status' && args.includes('--dir') && dir) {
  const result = spawnSync(
    'flock',
    [
      '-n',
      '-E',
      '75',
      join(dir, 'update.lock'),
      process.execPath,
      fileURLToPath(new URL('locked.mjs', import.meta.url)),
      ...args,
    ],
    { stdio: 'inherit' },
  )
  if (result.status === 75 && args[0] === 'once') console.log(JSON.stringify({ busy: true }))
  else process.exitCode = result.status ?? 1
} else {
  try {
    console.log(JSON.stringify(await main(args)))
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
}
