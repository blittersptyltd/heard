import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ChatComposer, StagedChatImages } from './room-chat'

function ComposerFixture() {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [sent, setSent] = useState('')
  return (
    <div className="mx-auto w-full max-w-3xl p-3">
      <ChatComposer
        roomId="synthetic"
        text={text}
        sending={false}
        imagesOnly
        onChange={setText}
        onPick={(picked) => setFiles((current) => [...current, ...picked])}
        hasAttachments={files.length > 0}
        attachmentCount={files.length}
        attachments={
          files.length ? (
            <StagedChatImages
              files={files}
              disabled={false}
              onRemove={(index) => setFiles((current) => current.filter((_, i) => i !== index))}
            />
          ) : undefined
        }
        onSubmit={(event) => {
          event.preventDefault()
          setSent(`${files.length} images: ${text}`)
          setFiles([])
          setText('')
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
