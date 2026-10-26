import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { uploadAttachment, type Attachment, type HeardClient } from '@heard/core'
import { prepareVideo } from '@/lib/client/videos'
import { AttachmentVideo } from './attachment-video'

// H.264: 1.2 seconds black, then blue. A first-frame-only capture produces a black poster.
const fixture = new URL('../../e2e/fixtures/video-preview.mp4', import.meta.url).href

type Mode = 'public' | 'encrypted' | 'thumbnail' | 'unsupported' | 'download-failure'
function VideoStory({ mode = 'public' }: { mode?: Mode }) {
  const [media, setMedia] = useState<{ heard: HeardClient; attachment: Attachment } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const urls: string[] = []
    let cancelled = false
    const matrix = {
      mxcUrlToHttp: (url: string) => url,
      getAccessToken: () => '',
      getMediaConfig: async () => ({ 'm.upload.size': 24 * 1024 * 1024 }),
      uploadContent: async (blob: Blob) => {
        const url = URL.createObjectURL(blob)
        urls.push(url)
        return { content_uri: url }
      },
    } as unknown as HeardClient['matrix']
    async function load() {
      try {
        const blob =
          mode === 'unsupported'
            ? new Blob(['not a video'], { type: 'video/mp4' })
            : await (await fetch(fixture)).blob()
        if (cancelled) return
        const input =
          mode === 'thumbnail'
            ? await prepareVideo(
                new File([blob], 'video.mp4', { type: 'video/mp4' }),
                24 * 1024 * 1024,
              )
            : { blob, mimetype: 'video/mp4', width: 160, height: 100, duration: 2000 }
        const attachment = await uploadAttachment(
          matrix,
          { hasEncryptionStateEvent: () => mode === 'encrypted' } as Parameters<
            typeof uploadAttachment
          >[1],
          input,
        )
        if (mode === 'download-failure') attachment.url = '/missing-video.mp4'
        if (!cancelled) setMedia({ heard: { matrix } as HeardClient, attachment })
      } catch (cause) {
        if (!cancelled) setError(String(cause))
      } finally {
        if (cancelled) urls.forEach((url) => URL.revokeObjectURL(url))
      }
    }
    void load()
    return () => {
      cancelled = true
      urls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [mode])
  if (error) return <p role="alert">{error}</p>
  return <div className="mx-auto max-w-lg p-4">{media && <AttachmentVideo {...media} />}</div>
}
const meta = { title: 'Heard/Attachment video', component: VideoStory } satisfies Meta<
  typeof VideoStory
>
export default meta
type Story = StoryObj<typeof meta>
export const PublicWithoutPoster: Story = { args: { mode: 'public' } }
export const EncryptedWithoutPoster: Story = { args: { mode: 'encrypted' } }
export const UploadedPoster: Story = { args: { mode: 'thumbnail' } }
export const UnsupportedVideo: Story = { args: { mode: 'unsupported' } }
export const DownloadFailure: Story = { args: { mode: 'download-failure' } }
