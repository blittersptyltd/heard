import { afterEach, describe, expect, it, vi } from 'vitest'
import { prepareAvatar } from '@/lib/client/images'

afterEach(() => {
  vi.unstubAllGlobals()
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
