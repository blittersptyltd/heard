import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { uploadAttachment, type Attachment, type HeardClient } from '@heard/core'
import { prepareImage } from '@/lib/client/images'
import { AttachmentImage, AttachmentReadyContext, attachmentPreviewKey } from './attachment-image'
import { PostImages } from './post-images'
import { PostList } from './post-list'

type Mode = 'legacy' | 'encrypted' | 'new' | 'failure' | 'gif' | 'encrypted-gif' | 'legacy-gif'
const animatedFixture = new URL('../../e2e/fixtures/animated.gif', import.meta.url).href
function ImageStory({
  mode = 'legacy',
  view = 'image',
}: {
  mode?: Mode
  view?: 'image' | 'post' | 'feed'
}) {
  const [media, setMedia] = useState<{ heard: HeardClient; attachment: Attachment } | null>(null)
  const [width, setWidth] = useState(150)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const urls: string[] = []
    let cancelled = false
    const matrix = {
      getAccountData: () => undefined,
      on: () => {},
      off: () => {},
      getRoom: () => null,
      getProfileInfo: async () => ({ displayname: 'GIF creator' }),
      mxcUrlToHttp: (url: string) => url,
      getAccessToken: () => '',
      getMediaConfig: async () => ({ 'm.upload.size': 24 * 1024 * 1024 }),
      uploadContent: async (blob: Blob) => {
        const url = URL.createObjectURL(blob)
        urls.push(url)
        return { content_uri: url }
      },
    } as unknown as HeardClient['matrix']
    async function prepare() {
      const canvas = document.createElement('canvas')
      canvas.width = 1200
      canvas.height = 2400
      const ctx = canvas.getContext('2d')!
      const gradient = ctx.createLinearGradient(0, 0, 1200, 2400)
      gradient.addColorStop(0, '#94c3dd')
      gradient.addColorStop(1, '#263742')
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, 1200, 2400)
      ctx.fillStyle = '#ffffff'
      ctx.font = 'bold 70px sans-serif'
      ctx.fillText('PHOTO DETAIL', 80, 160)
      for (let y = 250; y < 2300; y += 140) {
        ctx.font = '36px sans-serif'
        ctx.fillText('Fine text, smooth curves', 80, y)
        ctx.beginPath()
        ctx.arc(600, y + 55, 200, 0, Math.PI)
        ctx.lineWidth = 4
        ctx.strokeStyle = '#ffffff'
        ctx.stroke()
      }
      const png = await new Promise<Blob>((resolve) =>
        canvas.toBlob((blob) => resolve(blob!), 'image/png'),
      )
      const thumb = document.createElement('canvas')
      thumb.width = 200
      thumb.height = 400
      thumb.getContext('2d')!.drawImage(canvas, 0, 0, 200, 400)
      const thumbBlob = await new Promise<Blob>((resolve) =>
        thumb.toBlob((blob) => resolve(blob!), 'image/png'),
      )
      const gif = mode.includes('gif')
      const input = gif
        ? await prepareImage(
            new File([await (await fetch(animatedFixture)).blob()], 'giphy.gif', {
              type: 'image/gif',
            }),
          )
        : mode === 'new'
          ? await prepareImage(new File([png], 'detail.png', { type: 'image/png' }))
          : {
              blob: png,
              mimetype: 'image/png',
              width: 1200,
              height: 2400,
              thumbnail: { blob: thumbBlob, mimetype: 'image/png', width: 200, height: 400 },
            }
      const attachment = await uploadAttachment(
        matrix,
        {
          hasEncryptionStateEvent: () => mode === 'encrypted' || mode === 'encrypted-gif',
        } as Parameters<typeof uploadAttachment>[1],
        input,
      )
      // Older clients/SDKs may attach a still thumbnail to an animated original.
      if (mode === 'legacy-gif') {
        const url = URL.createObjectURL(thumbBlob)
        urls.push(url)
        attachment.thumbnail = {
          url,
          info: { mimetype: 'image/png', size: thumbBlob.size, w: 200, h: 400 },
        }
      }
      if (mode === 'failure') attachment.url = '/missing-original-photo.png'
      if (!cancelled) setMedia({ heard: { matrix } as HeardClient, attachment })
    }
    void prepare()
      .catch((cause) => {
        if (!cancelled) setError(String(cause))
      })
      .finally(() => {
        if (cancelled) urls.forEach((url) => URL.revokeObjectURL(url))
      })
    return () => {
      cancelled = true
      urls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [mode])
  if (view === 'feed')
    return (
      <main className="home-shell">
        <header className="p-4">heard</header>
        <div className="home-feed">
          {media && (
            <PostList
              heard={media.heard}
              presentation="home"
              roomIds={[]}
              posts={[
                {
                  eventId: '$gif',
                  roomId: '!fixture:local',
                  author: '@creator:local',
                  authorName: 'GIF creator',
                  ts: 1_793_051_898_066,
                  wasEncrypted: false,
                  body: 'An animation to play when you want.',
                  images: [media.attachment],
                  mentions: [],
                },
              ]}
            />
          )}
        </div>
      </main>
    )
  return (
    <main className="p-4">
      <div className="mb-4 flex flex-wrap gap-3">
        <button className="min-h-11 rounded-full border px-4" onClick={() => setWidth(340)}>
          Card size
        </button>
        <button className="min-h-11 rounded-full border px-4" onClick={() => setWidth(600)}>
          Detail size
        </button>
      </div>
      <p role="status">{ready ? 'Preview ready' : 'Loading preview'}</p>
      {error && <p role="alert">{error}</p>}
      <div style={{ width, maxWidth: '100%' }}>
        {media && (
          <AttachmentReadyContext.Provider
            value={(key) => {
              if (key === attachmentPreviewKey(media.attachment)) setReady(true)
            }}
          >
            {view === 'post' ? (
              <PostImages heard={media.heard} images={[media.attachment]} zoomable />
            ) : (
              <AttachmentImage {...media} alt="Fine detail test image" gifControls />
            )}
          </AttachmentReadyContext.Provider>
        )}
      </div>
    </main>
  )
}
const meta = { title: 'Heard/Attachment image', component: ImageStory } satisfies Meta<
  typeof ImageStory
>
export default meta
type Story = StoryObj<typeof meta>
export const Legacy: Story = { args: { mode: 'legacy' } }
export const Encrypted: Story = { args: { mode: 'encrypted' } }
export const NewUpload: Story = { args: { mode: 'new' } }
export const FailedOriginal: Story = { args: { mode: 'failure' } }
export const AnimatedGif: Story = { args: { mode: 'gif' } }
export const EncryptedGif: Story = { args: { mode: 'encrypted-gif' } }
export const LegacyGif: Story = { args: { mode: 'legacy-gif' } }
export const GifPost: Story = { args: { mode: 'gif', view: 'post' } }
export const GifFeed: Story = { args: { mode: 'gif', view: 'feed' } }
