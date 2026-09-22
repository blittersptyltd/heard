import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fetchBrandContext, summarizeBrandHtml } from '../src/brand.js'
import { SOUL_TEMPLATE, defaultSoulPath, readSoul, updateSoul } from '../src/soul.js'

const BUNDLED = (() => {
  const inner = `<!DOCTYPE html><html><head><title>heard</title>
<meta name="description" content="Brand system">
</head><body>
<div>01 — Mission</div>
<p>Heard exists so the people closest to you can say anything.</p>
<div>07 — Colour</div>
<p>Cocoa carries the brand, ochre is the single accent.</p>
<div>Cocoa · primary</div>
<div style="font-weight:700">500</div><div>#866E58</div>
<div style="font-family:'Manrope',system-ui,sans-serif">Aa</div>
</body></html>`
  return `<html><body><script type="__bundler/template">${JSON.stringify(inner)}</script></body></html>`
})()

const PLAIN = `<!doctype html><html><head>
<title>Northwind</title>
<meta name="description" content="A paper studio">
<style>:root { --ink: #1a1a1a; --paper: #f4f1ea; --font-sans: "Newsreader", serif; }</style>
</head><body><h1>Northwind</h1><p>Quiet type on warm paper.</p></body></html>`

describe('soul file', () => {
  it('creates a starter template, then replaces it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'heard-soul-'))
    const path = defaultSoulPath(dir)
    const created = await readSoul(path)
    expect(created.created).toBe(true)
    expect(created.text).toBe(SOUL_TEMPLATE)
    expect(created.text).toMatch(/The person you post for/)
    expect(readFileSync(path, 'utf8')).toBe(SOUL_TEMPLATE)

    const again = await readSoul(path)
    expect(again.created).toBe(false)

    const updated = await updateSoul(path, '# Soul\n\nName: Ada\n')
    expect(updated.created).toBe(false)
    expect(updated.text).toContain('Name: Ada')
    expect((await readSoul(path)).text).toContain('Name: Ada')
    await expect(updateSoul(path, '   ')).rejects.toThrow(/empty/)
  })
})

describe('brand context', () => {
  it('summarises a plain HTML design system', () => {
    const brand = summarizeBrandHtml(PLAIN, 'https://example.com/brand')
    expect(brand.title).toBe('Northwind')
    expect(brand.description).toBe('A paper studio')
    expect(brand.fonts).toContain('Newsreader')
    expect(brand.colors).toEqual(
      expect.arrayContaining([
        { name: 'ink', value: '#1a1a1a' },
        { name: 'paper', value: '#f4f1ea' },
      ]),
    )
    expect(brand.summary).toContain('Quiet type on warm paper')
    expect(brand.summary).toContain('https://example.com/brand')
  })

  it('unwraps a bundled brand reference and names colour swatches', () => {
    const brand = summarizeBrandHtml(
      BUNDLED,
      'https://braddown.github.io/heard-design-html/reference/index.html',
    )
    expect(brand.title).toBe('heard')
    expect(brand.fonts).toContain('Manrope')
    expect(brand.colors).toContainEqual({ name: 'Cocoa · primary 500', value: '#866E58' })
    expect(brand.sections.map((s) => s.heading)).toEqual(
      expect.arrayContaining(['01 — Mission', '07 — Colour']),
    )
    expect(brand.summary).toMatch(/Cocoa carries the brand/)
    expect(brand.summary).not.toContain('__bundler')
  })

  it('fetches with the provided fetch and rejects non-http urls', async () => {
    const brand = await fetchBrandContext('https://example.com/reference', {
      fetch: async () =>
        new Response(PLAIN, { status: 200, headers: { 'content-type': 'text/html' } }),
    })
    expect(brand.title).toBe('Northwind')
    await expect(fetchBrandContext('file:///etc/passwd')).rejects.toThrow(/http/)
    await expect(
      fetchBrandContext('https://example.com/big', {
        maxBytes: 20,
        fetch: async () =>
          new Response(PLAIN, { status: 200, headers: { 'content-length': '999' } }),
      }),
    ).rejects.toThrow(/too large/)
  })
})
