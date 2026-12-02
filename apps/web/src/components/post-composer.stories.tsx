import { useEffect, useMemo, useState } from 'react'
import type { HeardClient } from '@heard/core'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { PostComposer } from './post-composer'
import { HomePostAction } from './home-post-action'
import { CreatePostDialog } from './create-post-dialog'

/** Real preparation, upload and submit flow with local synthetic transport endpoints. */
function PostingFixture({ fromHome = false }: { fromHome?: boolean }) {
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    if (!fromHome) return
    const timer = window.setTimeout(() => setConnected(true), 5000)
    return () => window.clearTimeout(timer)
  }, [fromHome])
  const [posted, setPosted] = useState(false)
  const heard = useMemo(() => {
    const room = {
      currentState: { getStateEvents: () => null },
      hasEncryptionStateEvent: () => false,
    }
    return {
      userId: '@alex:fixture.test',
      profileRoomId: '!connections:fixture.test',
      matrix: {
        getRoom: () => room,
        getRooms: () => [],
        getAccountData: () => undefined,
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
  if (fromHome)
    return <HomePostAction heard={connected ? heard : null} name="Alex" failed={false} />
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
export const FromHome: Story = { args: { fromHome: true } }

function EditAssistantPostFixture() {
  const [saved, setSaved] = useState(false)
  const post = {
    roomId: '!connections:fixture.test',
    eventId: '$existing',
    author: '@alex:fixture.test',
    body: 'Original assistant post',
    ts: 1,
    wasEncrypted: false,
    mentions: [],
    images: [
      { url: 'mxc://fixture.test/photo', info: { mimetype: 'image/png', size: 4, w: 1, h: 1 } },
    ],
  }
  const heard = useMemo(() => {
    const original = {
      getType: () => 'au.heard.post',
      getSender: () => post.author,
      isRedacted: () => false,
      getOriginalContent: () => ({ body: post.body }),
    }
    const room = {
      findEventById: () => original,
      hasEncryptionStateEvent: () => true,
      currentState: {
        getStateEvents: (type: string) => ({
          getContent: () =>
            type === 'au.heard.group'
              ? { kind: 'profile' }
              : type === 'm.room.power_levels'
                ? { users: { [post.author]: 100 } }
                : {},
        }),
      },
    }
    return {
      userId: post.author,
      matrix: {
        getUserId: () => post.author,
        getRoom: () => room,
        getRooms: () => [],
        getAccessToken: () => null,
        mxcUrlToHttp: () => '/storybook/existing-photo',
        getMediaConfig: async () => ({ 'm.upload.size': 24 * 1024 * 1024 }),
        uploadContent: async (body: Blob) => {
          const r = await fetch('/storybook/post-upload', { method: 'POST', body })
          if (!r.ok) throw Error('Upload failed')
          return r.json()
        },
        sendEvent: async (roomId: string, type: string, content: unknown) => {
          const r = await fetch('/storybook/post-submit', {
            method: 'POST',
            body: JSON.stringify({ roomId, type, content }),
          })
          if (!r.ok) throw Error('Save failed')
          return r.json()
        },
      },
    } as unknown as HeardClient
    // The fixture transport always represents this same stored post.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return saved ? (
    <p role="status">Post changes saved.</p>
  ) : (
    <PostComposer
      heard={heard}
      post={post}
      audiences={[{ roomId: post.roomId, label: 'Connections' }]}
      onPosted={() => setSaved(true)}
    />
  )
}
export const EditAssistantPost: Story = { render: () => <EditAssistantPostFixture /> }
