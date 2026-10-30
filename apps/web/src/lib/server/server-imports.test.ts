import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

describe('server code', () => {
  // @heard/core loads matrix-js-sdk; a route importing it crashes with "Multiple matrix-js-sdk entrypoints".
  it('does not import @heard/core from API routes or server libraries', () => {
    const root = join(__dirname, '..', '..')
    const offenders = [
      ...sources(join(root, 'app', 'api')),
      ...sources(join(root, 'lib', 'server')),
    ].filter((file) => /from ['"]@heard\/core['"]/.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
  })
})
