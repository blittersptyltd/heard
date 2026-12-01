import { fixture, roomId, bot } from '../../../../packages/core/test/fixtures/hermes-chat'
import type { HeardClient } from '@heard/core'
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { RoomChat } from './room-chat'
import { UpdateAvailable } from './fresh-build'

function ChatFixture({ saved = false }: { saved?: boolean }) {
  const [test] = useState(() => {
    const chat = fixture()
    if (saved) chat.savedHistory()
    return chat
  })
  return (
    <div className="mx-auto flex h-screen max-w-4xl flex-col bg-background text-foreground">
      <button className="min-h-11 border-b border-border" onClick={() => test.finish()}>
        Finish streaming reply
      </button>
      <button className="min-h-11 border-b border-border" onClick={() => test.working()}>
        Show typing
      </button>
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
export const SavedHistory: StoryObj<typeof meta> = { args: { saved: true } }
export const UpdateReady: StoryObj<typeof meta> = {
  render: () => <UpdateAvailable onReload={() => {}} />,
}
