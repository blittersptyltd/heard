import { fixture, roomId, bot } from '../../../../packages/core/test/fixtures/hermes-chat'
import type { HeardClient } from '@heard/core'
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { RoomChat } from './room-chat'
import { UpdateAvailable } from './fresh-build'

function ChatFixture({
  saved = false,
  scenario,
}: {
  saved?: boolean
  scenario?: 'mirror' | 'ordinary' | 'photo'
}) {
  const [test] = useState(() => {
    const chat = fixture()
    if (saved) chat.savedHistory()
    if (scenario === 'photo') chat.previewPhoto()
    if (scenario === 'mirror' || scenario === 'ordinary')
      chat.conversationHistory(scenario === 'mirror')
    return chat
  })
  return (
    <div className="mx-auto flex h-screen max-w-4xl flex-col bg-background text-foreground">
      {scenario === 'photo' ? (
        <>
          <button className="min-h-11" onClick={() => void test.savePhoto(false, true)}>
            Deliver early photo
          </button>
          <button className="min-h-11" onClick={() => void test.savePhoto()}>
            Save photo reply
          </button>
          <button className="min-h-11" onClick={() => void test.savePhoto(true)}>
            Queue next message
          </button>
        </>
      ) : (
        !scenario && (
          <>
            <button className="min-h-11 border-b border-border" onClick={() => test.finish()}>
              Finish streaming reply
            </button>
            <button className="min-h-11 border-b border-border" onClick={() => test.working()}>
              Show typing
            </button>
          </>
        )
      )}
      <RoomChat
        heard={test.heard as unknown as HeardClient}
        roomId={roomId}
        partnerId={bot}
        partnerName="Hermes"
      />
    </div>
  )
}
const meta = { title: 'Heard/Hermes chat integration', component: ChatFixture } satisfies Meta<
  typeof ChatFixture
>
export default meta
export const Conversation: StoryObj<typeof meta> = {}
export const PhotoReply: StoryObj<typeof meta> = { args: { scenario: 'photo' } }
export const MirrorNotification: StoryObj<typeof meta> = { args: { scenario: 'mirror' } }
export const OrdinaryNotification: StoryObj<typeof meta> = { args: { scenario: 'ordinary' } }
export const SavedHistory: StoryObj<typeof meta> = { args: { saved: true } }
export const UpdateReady: StoryObj<typeof meta> = {
  render: () => <UpdateAvailable onReload={() => {}} />,
}

function SocialPhotoFixture() {
  const [receipt, setReceipt] = useState('Nothing sent')
  const [chat] = useState(() => {
    const test = fixture(true)
    const client = test.heard.matrix
    client.getMediaConfig = async () => ({})
    client.uploadContent = async () => ({ content_uri: 'mxc://example.test/photo' })
    client.sendEvent = (async (
      _room: string,
      _type: string,
      content: { body: string; images?: unknown[] },
    ) => {
      setReceipt(String(content.images?.length ?? 0) + ' photos • ' + content.body)
      return { event_id: '$sent' }
    }) as typeof client.sendEvent
    return test
  })
  return (
    <div className="mx-auto flex h-screen max-w-4xl flex-col bg-background text-foreground">
      <output aria-label="Test delivery">{receipt}</output>
      <RoomChat
        heard={chat.heard as unknown as HeardClient}
        roomId={roomId}
        partnerId={bot}
        partnerName="Persona"
        chatKind="social"
      />
    </div>
  )
}
export const SocialPhotos: StoryObj<typeof meta> = { render: () => <SocialPhotoFixture /> }
