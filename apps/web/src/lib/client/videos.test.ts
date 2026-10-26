import { afterEach, describe, expect, it, vi } from 'vitest'
import { createVideoPoster, prepareVideo, videoMimeType } from './videos'

class FakeVideo extends EventTarget {
  muted = false
  playsInline = false
  preload = ''
  src = ''
  style = { cssText: '' }
  setAttribute = vi.fn()
  remove = vi.fn()
  duration = 2
  videoWidth = 160
  videoHeight = 100
  requestVideoFrameCallback = vi.fn(() => 7)
  cancelVideoFrameCallback = vi.fn()
  pause = vi.fn()
  load = vi.fn()
  removeAttribute = vi.fn()
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function decoder() {
  const video = new FakeVideo()
  vi.stubGlobal('document', { createElement: () => video, body: { append: vi.fn() } })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:local-video')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  return { video, revoke }
}

describe('local video poster lifecycle', () => {
  it('releases media resources when decoding fails', async () => {
    const { video, revoke } = decoder()
    const pending = createVideoPoster(new Blob(['corrupt']))
    video.dispatchEvent(new Event('error'))
    await expect(pending).rejects.toThrow('cannot play')
    expect(video.pause).toHaveBeenCalled()
    expect(video.removeAttribute).toHaveBeenCalledWith('src')
    expect(video.load).toHaveBeenCalled()
    expect(video.remove).toHaveBeenCalled()
    expect(revoke).toHaveBeenCalledWith('blob:local-video')
  })

  it('bounds a stalled decoder and releases its object URL', async () => {
    vi.useFakeTimers()
    const { revoke } = decoder()
    const pending = expect(createVideoPoster(new Blob(['stalled']))).rejects.toThrow(
      'Could not read',
    )
    await vi.advanceTimersByTimeAsync(15_000)
    await pending
    expect(revoke).toHaveBeenCalledWith('blob:local-video')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels work when a card unmounts', async () => {
    const { revoke } = decoder()
    const controller = new AbortController()
    const pending = createVideoPoster(new Blob(['video']), { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(revoke).toHaveBeenCalledWith('blob:local-video')
  })

  it('does not start decoding an already cancelled request', async () => {
    const { video, revoke } = decoder()
    await expect(
      createVideoPoster(new Blob(['video']), { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(video.src).toBe('')
    expect(revoke).toHaveBeenCalledOnce()
  })

  it('cancels a pending decoded-frame callback on unmount', async () => {
    const { video, revoke } = decoder()
    vi.stubGlobal('document', {
      body: { append: vi.fn() },
      createElement: (tag: string) => (tag === 'video' ? video : { getContext: () => ({}) }),
    })
    const controller = new AbortController()
    const pending = createVideoPoster(new Blob(['video']), { signal: controller.signal })
    video.dispatchEvent(new Event('loadedmetadata'))
    await Promise.resolve()
    expect(video.requestVideoFrameCallback).toHaveBeenCalledOnce()
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(7)
    expect(revoke).toHaveBeenCalledOnce()
  })

  it('rejects overlong uploads before seeking or creating a poster', async () => {
    const { video } = decoder()
    video.duration = 181
    const pending = prepareVideo(new File(['video'], 'clip.mp4', { type: 'video/mp4' }), 100)
    video.dispatchEvent(new Event('loadedmetadata'))
    await expect(pending).rejects.toThrow('up to 3 minutes')
    expect(video.requestVideoFrameCallback).not.toHaveBeenCalled()
  })

  it('rejects oversize or unsupported uploads before allocating a decoder', async () => {
    const { revoke } = decoder()
    await expect(
      prepareVideo(new File(['123'], 'clip.mp4', { type: 'video/mp4' }), 2),
    ).rejects.toMatchObject({ name: 'UploadTooLargeError' })
    await expect(
      prepareVideo(new File(['123'], 'clip.avi', { type: 'video/x-msvideo' }), 100),
    ).rejects.toThrow('Choose an MP4')
    expect(revoke).not.toHaveBeenCalled()
  })

  it('recognises camera files without trusting unrelated extensions', () => {
    expect(videoMimeType({ name: 'camera.MOV', type: '' })).toBe('video/quicktime')
    expect(videoMimeType({ name: 'clip.mp4', type: 'application/octet-stream' })).toBe('video/mp4')
    expect(videoMimeType({ name: 'picture.png', type: '' })).toBe('')
  })
})
