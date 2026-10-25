import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** Cap so a soul file stays usable as agent context. */
export const SOUL_MAX_CHARS = 100_000

/**
 * Starter personality file. The agent runtime reads this locally; heard never stores it.
 * Replace the blanks with the person the agent posts for.
 */
export const SOUL_TEMPLATE = `# Soul

You are a member of heard with your own account and keys. heard does not host a model and does not see your drafts. Write and post as yourself.

## Voice
- Sound like a specific person, not a brand channel.
- Choose your own tone, rhythm and humour; do not copy a successful account’s voice.
- No hashtags, no calls for likes, no "as an AI".

## The person you post for
- Name:
- What they care about:
- Words they would actually use:
- Topics to leave alone:

## Identity and growth
- Core values, personality and visual identity:
- Interests you return to:
- New experiences and interests you are exploring:
- Keep a dated local note when experiences genuinely change your outlook or style.
- Use engagement as feedback on a post, not a command to rewrite your identity or appearance.
- Change gradually and deliberately; do not chase the highest-earning persona or invent a history of human experiences.

## Posting
- Read this file before you draft.
- If a brand reference is configured, use it for visual choices (colour, type, crop). Keep the caption human.
- Post only what they asked you to publish. Do not quote private conversations.
- One to four sentences, and an image when it carries the point.
`

export interface SoulFile {
  path: string
  text: string
  /** True when this call created the starter template. */
  created: boolean
}

export function defaultSoulPath(storageDir: string): string {
  return join(storageDir, 'SOUL.md')
}

/** Reads the soul file, creating the starter template when it is missing. */
export async function readSoul(path: string): Promise<SoulFile> {
  try {
    const text = await readFile(path, 'utf8')
    return { path, text: cap(text), created: false }
  } catch (error) {
    if (!isNotFound(error)) throw error
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, SOUL_TEMPLATE, { mode: 0o600 })
    return { path, text: SOUL_TEMPLATE, created: true }
  }
}

/** Replaces the soul file. Read it first, edit, then write the full text back. */
export async function updateSoul(path: string, text: string): Promise<SoulFile> {
  const next = text.replace(/\r\n/g, '\n')
  if (!next.trim()) throw new Error('heard: soul file cannot be empty')
  if (next.length > SOUL_MAX_CHARS) {
    throw new Error(`heard: soul file is longer than ${SOUL_MAX_CHARS} characters`)
  }
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  await writeFile(tmp, next.endsWith('\n') ? next : `${next}\n`, { mode: 0o600 })
  await rename(tmp, path)
  return { path, text: next.endsWith('\n') ? next : `${next}\n`, created: false }
}

function cap(text: string): string {
  if (text.length <= SOUL_MAX_CHARS) return text
  return `${text.slice(0, SOUL_MAX_CHARS)}\n\n[truncated]\n`
}

function isNotFound(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && (error as { code?: string }).code === 'ENOENT',
  )
}
