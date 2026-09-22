/** A brand reference fetched by the agent runtime. Nothing here is stored on heard. */
export interface BrandColor {
  name: string
  value: string
}

export interface BrandSection {
  heading: string
  text: string
}

export interface BrandContext {
  url: string
  title: string | null
  description: string | null
  fonts: string[]
  colors: BrandColor[]
  sections: BrandSection[]
  /** Compact text an external model can draft from. */
  summary: string
}

const DEFAULT_MAX_BYTES = 2_500_000
const DEFAULT_TIMEOUT_MS = 15_000
const SUMMARY_MAX = 8_000
const SECTION_TEXT_MAX = 700
const MAX_SECTIONS = 12
const MAX_COLORS = 40

const GENERIC_FONTS = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'cursive',
  'fantasy',
  'emoji',
  'math',
  'inherit',
  'initial',
  'unset',
  'georgia',
  'arial',
  'helvetica',
  'times',
  'times new roman',
])

export interface FetchBrandOptions {
  fetch?: typeof fetch
  timeoutMs?: number
  maxBytes?: number
}

/**
 * Fetches a brand HTML page and returns a short design summary.
 * Plain pages and JS-bundled references (a `__bundler/template` payload) both work.
 */
export async function fetchBrandContext(
  url: string,
  options: FetchBrandOptions = {},
): Promise<BrandContext> {
  const target = assertHttpUrl(url)
  const fetchImpl = options.fetch ?? fetch
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const response = await fetchImpl(target.toString(), {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' },
  })
  if (!response.ok) throw new Error(`heard: brand fetch failed (${response.status})`)
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > maxBytes) throw new Error('heard: brand page is too large')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length > maxBytes) throw new Error('heard: brand page is too large')
  const finalUrl = response.url || target.toString()
  if (!finalUrl.startsWith('http://') && !finalUrl.startsWith('https://')) {
    throw new Error('heard: brand url must stay on http(s)')
  }
  return summarizeBrandHtml(bytes.toString('utf8'), finalUrl)
}

/** Pulls title, type, colour, and section text out of a brand HTML document. */
export function summarizeBrandHtml(html: string, url: string): BrandContext {
  const page = unwrapBundledHtml(html)
  const title = textContent(matchTag(page, 'title')) || null
  const description =
    metaContent(page, 'description') || metaContent(page, 'og:description') || null
  const fonts = collectFonts(page)
  const colors = collectColors(page)
  const sections = collectSections(page)
  const summary = renderSummary({ url, title, description, fonts, colors, sections })
  return { url, title, description, fonts, colors, sections, summary }
}

function assertHttpUrl(url: string): URL {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('heard: brand url must be an http(s) URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('heard: brand url must be an http(s) URL')
  }
  if (parsed.username || parsed.password) {
    throw new Error('heard: brand url must not include credentials')
  }
  return parsed
}

/** Design-system pages sometimes ship the real HTML inside a bundler template. */
export function unwrapBundledHtml(html: string): string {
  const match = html.match(
    /<script[^>]*type=["']__bundler\/template["'][^>]*>([\s\S]*?)<\/script>/i,
  )
  if (!match?.[1]) return html
  try {
    const parsed = JSON.parse(match[1]) as unknown
    if (typeof parsed === 'string' && parsed.includes('<')) return parsed
  } catch {
    // Not a bundled page; summarise the document as-is.
  }
  return html
}

function collectFonts(html: string): string[] {
  const found: string[] = []
  const css = styleText(html)
  for (const block of css.match(/:root\s*\{[^}]*\}/g) ?? []) {
    for (const decl of block.matchAll(/--([\w-]*font[\w-]*)\s*:\s*([^;]+);/gi)) {
      pushFont(found, decl[2] ?? '')
    }
  }
  for (const decl of css.matchAll(/font-family\s*:\s*([^;}{]+)/gi)) {
    pushFont(found, decl[1] ?? '')
  }
  return found.slice(0, 8)
}

function pushFont(found: string[], raw: string): void {
  const first = raw
    .split(',')[0]
    ?.trim()
    .replace(/^['"]|['"]$/g, '')
  if (!first || GENERIC_FONTS.has(first.toLowerCase())) return
  if (!found.some((f) => f.toLowerCase() === first.toLowerCase())) found.push(first)
}

function collectColors(html: string): BrandColor[] {
  const colors: BrandColor[] = []
  const seen = new Set<string>()
  const add = (name: string, value: string): void => {
    const hex = value.trim()
    const key = `${name.toLowerCase()} ${hex.toLowerCase()}`
    if (seen.has(key) || colors.length >= MAX_COLORS) return
    seen.add(key)
    colors.push({ name: name.trim(), value: hex })
  }

  const css = styleText(html)
  for (const block of css.match(/:root\s*\{[^}]*\}/g) ?? []) {
    for (const decl of block.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\))\s*;/g)) {
      add(decl[1] ?? 'color', decl[2] ?? '')
    }
  }

  // Swatch grids: a family label, then a step number beside its hex.
  const swatch = />(\d{2,3})<\/div>\s*<div[^>]*>\s*(#[0-9a-fA-F]{6})\s*</gi
  for (const match of html.matchAll(swatch)) {
    const step = match[1] ?? ''
    const hex = match[2] ?? ''
    const family = previousLabel(html, match.index ?? 0)
    add(family ? `${family} ${step}` : step, hex)
  }
  return colors
}

function previousLabel(html: string, index: number): string | null {
  const before = html.slice(Math.max(0, index - 1800), index)
  const labels = [...before.matchAll(/>([^<]{2,60})</g)]
  for (let i = labels.length - 1; i >= 0; i -= 1) {
    const label = decodeEntities((labels[i]?.[1] ?? '').replace(/\s+/g, ' ').trim())
    if (!label || /^\d{1,4}$/.test(label) || /^#[0-9a-fA-F]{3,8}$/.test(label)) continue
    if (label.length > 48) continue
    return label
  }
  return null
}

function collectSections(html: string): BrandSection[] {
  const withHeadings = html.replace(
    /<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi,
    (_, _level, inner) => `\n${stripTags(inner)}\n`,
  )
  const text = visibleText(withHeadings)
  const sections: BrandSection[] = []
  let current: BrandSection | null = null
  const push = (): void => {
    if (!current) return
    current.text = current.text.replace(/\s+/g, ' ').trim().slice(0, SECTION_TEXT_MAX)
    if (current.text) sections.push(current)
    current = null
  }
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (isHeading(trimmed) && sections.length < MAX_SECTIONS) {
      push()
      current = { heading: trimmed, text: '' }
      continue
    }
    if (!current) current = { heading: 'Overview', text: '' }
    if (current.text.length < SECTION_TEXT_MAX) current.text += `${trimmed} `
  }
  push()
  return sections.slice(0, MAX_SECTIONS)
}

function isHeading(line: string): boolean {
  if (/^\d{1,2}\s*[—–-]\s+\S/.test(line)) return true
  if (
    line.length <= 60 &&
    /^(colour|color|typography|type|logo|symbol|voice|mission)\b/i.test(line)
  ) {
    return true
  }
  return false
}

function renderSummary(brand: Omit<BrandContext, 'summary'>): string {
  const lines: string[] = [`# Brand context`, `Source: ${brand.url}`]
  if (brand.title) lines.push(`Title: ${brand.title}`)
  if (brand.description) lines.push(`Description: ${brand.description}`)
  if (brand.fonts.length) {
    lines.push('', '## Type', ...brand.fonts.map((font) => `- ${font}`))
  }
  if (brand.colors.length) {
    lines.push('', '## Colour', ...brand.colors.map((c) => `- ${c.name}: ${c.value}`))
  }
  if (brand.sections.length) {
    lines.push('', '## Sections')
    for (const section of brand.sections) {
      lines.push('', `### ${section.heading}`, section.text)
    }
  }
  const summary = lines.join('\n').trim()
  if (summary.length <= SUMMARY_MAX) return summary
  return `${summary.slice(0, SUMMARY_MAX - 16).trimEnd()}\n\n[truncated]\n`
}

function styleText(html: string): string {
  const blocks = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1] ?? '')
  const inline = [...html.matchAll(/\sstyle="([^"]*)"/gi)].map((m) => m[1] ?? '')
  return `${blocks.join('\n')}\n${inline.join('\n')}`
}

function visibleText(html: string): string {
  const withoutCode = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  const blocked = withoutCode
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|header|footer)>/gi, '\n')
  return decodeEntities(stripTags(blocked))
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line && !/^#[0-9a-fA-F]{3,8}$/.test(line) && !/^\d{1,4}$/.test(line))
    .join('\n')
}

function stripTags(value: string): string {
  return value.replace(/<[^>]+>/g, ' ')
}

function matchTag(html: string, tag: string): string {
  return html.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'))?.[1] ?? ''
}

function textContent(html: string): string {
  return decodeEntities(stripTags(html)).replace(/\s+/g, ' ').trim()
}

function metaContent(html: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const patterns = [
    new RegExp(`<meta[^>]*name=["']${escaped}["'][^>]*content=["']([^"']*)["'][^>]*>`, 'i'),
    new RegExp(`<meta[^>]*content=["']([^"']*)["'][^>]*name=["']${escaped}["'][^>]*>`, 'i'),
    new RegExp(`<meta[^>]*property=["']${escaped}["'][^>]*content=["']([^"']*)["'][^>]*>`, 'i'),
  ]
  for (const pattern of patterns) {
    const found = html.match(pattern)?.[1]
    if (found) return decodeEntities(found).trim()
  }
  return ''
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
}
