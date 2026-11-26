import { managementImageSelectionError } from './images'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { prepareAvatar, prepareImage, squareCrop } from '@/lib/client/images'
import { readFile } from 'node:fs/promises'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GIF uploads', () => {
  for (const type of ['image/gif', '']) {
    it(`preserves every frame byte with MIME type ${type || 'missing'}`, async () => {
      vi.stubGlobal(
        'Image',
        class {
          naturalWidth = 120
          naturalHeight = 80
          onload: (() => void) | null = null
          set src(_value: string) {
            this.onload?.()
          }
        },
      )
      const bytes = await readFile(new URL('../../../e2e/fixtures/animated.gif', import.meta.url))
      const file = new File([bytes], 'giphy.gif', { type })
      const result = await prepareImage(file)
      expect(result.mimetype).toBe('image/gif')
      expect(Buffer.from(await result.blob.arrayBuffer())).toEqual(bytes)
      expect(result.width).toBe(120)
      expect(result.height).toBe(80)
      expect(result.thumbnail).toBeUndefined()
    })
  }
})

describe('prepareAvatar', () => {
  it('encodes the photo before revoking its object URL', async () => {
    const events: string[] = []
    vi.stubGlobal('URL', {
      createObjectURL: () => {
        events.push('create')
        return 'blob:photo'
      },
      revokeObjectURL: () => {
        events.push('revoke')
      },
    })

    class FakeImage {
      naturalWidth = 8
      naturalHeight = 4
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      decode = () => {
        events.push('decode')
        return Promise.resolve()
      }
      set src(_value: string) {
        events.push('src')
        this.onload?.()
      }
    }
    vi.stubGlobal('Image', FakeImage)

    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          fillStyle: '',
          fillRect: () => events.push('fill'),
          drawImage: () => events.push('draw'),
        }),
        toBlob: (callback: (blob: Blob | null) => void) => {
          events.push('encode')
          callback(new Blob(['jpeg'], { type: 'image/jpeg' }))
        },
      }),
    })

    const prepared = await prepareAvatar(new Blob(['photo'], { type: 'image/jpeg' }))
    expect(prepared.mimetype).toBe('image/jpeg')
    expect(prepared.blob.size).toBeGreaterThan(0)

    const drawAt = events.indexOf('draw')
    const encodeAt = events.indexOf('encode')
    const revokeAt = events.indexOf('revoke')
    expect(drawAt).toBeGreaterThan(-1)
    expect(encodeAt).toBeGreaterThan(drawAt)
    expect(revokeAt).toBeGreaterThan(encodeAt)
  })
})

describe('squareCrop', () => {
  it('keeps the largest centred square at zoom 1', () => {
    expect(squareCrop(400, 200, 1)).toEqual({ side: 200, x: 100, y: 0 })
  })
  it('zooms in around the chosen centre and never leaves the image', () => {
    expect(squareCrop(400, 200, 2, 300, 100)).toEqual({ side: 100, x: 250, y: 50 })
    expect(squareCrop(400, 200, 2, 0, 0)).toEqual({ side: 100, x: 0, y: 0 })
    expect(squareCrop(400, 200, 2, 999, 999)).toEqual({ side: 100, x: 300, y: 100 })
    expect(squareCrop(400, 200, 99).side).toBe(50)
  })
})

it('rejects invalid management selections before staging and names the problem', () => {
  const file = (name: string, size: number, type = 'image/png') => ({ name, size, type }) as File
  expect(managementImageSelectionError([file('valid.png', 24 * 1024 * 1024)], 3)).toBeNull()
  expect(managementImageSelectionError([file('large.png', 24 * 1024 * 1024 + 1)], 0)).toContain(
    'large.png is larger than 24 MB',
  )
  expect(managementImageSelectionError([file('empty.png', 0)], 0)).toContain('empty.png is empty')
  expect(managementImageSelectionError([file('clip.mp4', 10, 'video/mp4')], 0)).toContain(
    'Images only.',
  )
  expect(managementImageSelectionError([file('new.png', 10)], 4)).toContain('4 attached')
})
