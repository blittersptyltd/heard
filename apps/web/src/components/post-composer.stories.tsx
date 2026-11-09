import { useMemo, useState } from 'react'
import type { HeardClient } from '@heard/core'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { PostComposer } from './post-composer'
import { CreatePostDialog } from './create-post-dialog'

/** Real preparation, upload and submit flow with local synthetic transport endpoints. */
function PostingFixture() {
  const [posted, setPosted] = useState(false)
  const heard = useMemo(() => {
    const room = {
      currentState: { getStateEvents: () => null },
      hasEncryptionStateEvent: () => false,
    }
    return {
      userId: '@alex:fixture.test',
      matrix: {
        getRoom: () => room,
        getRooms: () => [],
        getUserId: () => '@alex:fixture.test',
        getMediaConfig: async () => ({ 'm.upload.size': 24 * 1024 * 1024 }),
        uploadContent: async (body: Blob) => {
          const response = await fetch('/storybook/post-upload', { method: 'POST', body })
          if (!response.ok) throw new Error('Fixture upload failed')
          return response.json()
        },
        sendEvent: async (roomId: string, type: string, content: unknown) => {
          const response = await fetch('/storybook/post-submit', {
            method: 'POST',
            body: JSON.stringify({ roomId, type, content }),
          })
          if (!response.ok) throw new Error('Fixture post failed')
          return response.json()
        },
      },
    } as unknown as HeardClient
  }, [])
  return (
    <>
      <CreatePostDialog context="Your profile">
        {(close) => (
          <PostComposer
            heard={heard}
            audiences={[
              { roomId: '!everyone:fixture.test', label: 'Everyone' },
              { roomId: '!connections:fixture.test', label: 'Connections' },
            ]}
            onPosted={() => {
              setPosted(true)
              close()
            }}
          />
        )}
      </CreatePostDialog>
      {posted && <p role="status">Post published.</p>}
    </>
  )
}

const meta = {
  title: 'Heard/Post composer',
  component: PostingFixture,
  parameters: { layout: 'padded' },
} satisfies Meta<typeof PostingFixture>
export default meta
type Story = StoryObj<typeof meta>
export const Images: Story = {}
