import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ChatComposer, StagedChatImages } from './room-chat'

function ComposerFixture({ uploadDelay = 0 }: { uploadDelay?: number }) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [sent, setSent] = useState('')
  const [sending, setSending] = useState(false)
  return (
    <div className="mx-auto w-full max-w-3xl p-3">
      <ChatComposer
        roomId="synthetic"
        text={text}
        sending={sending}
        imagesOnly
        onChange={setText}
        onPick={(picked) => setFiles((current) => [...current, ...picked])}
        hasAttachments={files.length > 0}
        attachmentCount={files.length}
        attachments={
          files.length ? (
            <StagedChatImages
              files={files}
              disabled={sending}
              onRemove={(index) => setFiles((current) => current.filter((_, i) => i !== index))}
            />
          ) : undefined
        }
        onSubmit={async (event) => {
          event.preventDefault()
          setSending(true)
          if (uploadDelay) await new Promise((resolve) => setTimeout(resolve, uploadDelay))
          setSent(`${files.length} images: ${text}`)
          setFiles([])
          setText('')
          setSending(false)
        }}
      />
      <output aria-label="Submitted message">{sent}</output>
    </div>
  )
}
const meta = { title: 'Heard/Management composer', component: ComposerFixture } satisfies Meta<
  typeof ComposerFixture
>
export default meta
type Story = StoryObj<typeof meta>
export const Images: Story = {}
export const Uploading: Story = { args: { uploadDelay: 3000 } }
