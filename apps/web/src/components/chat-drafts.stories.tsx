import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { chatDraft } from '@/lib/client/chat-drafts'
import { ChatComposer, ChatMessageRow, MessageMeta, StagedChatImages } from './room-chat'
import { useConversationScroll } from './messenger-layout'

function Conversation({ client, roomId }: { client: object; roomId: string }) {
  const draft = chatDraft(client, '@reader:fixture.test', 'fixture-device', roomId)
  const { text, staged, sending, error } = useSyncExternalStore(
    draft.subscribe,
    draft.getSnapshot,
    draft.getSnapshot,
  )
  const [ready, setReady] = useState(false)
  const { timeline } = useConversationScroll(roomId, ready)
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 100)
    return () => clearTimeout(timer)
  }, [])
  return (
    <>
      <ol ref={timeline} className="chat-messages" aria-label="Messages">
        {ready ? (
          Array.from({ length: 35 }, (_, i) => {
            const body = `${roomId} message ${i + 1}. Copy something from this conversation and return to your draft.`
            return (
              <ChatMessageRow
                key={i}
                id={`message-${roomId}-${i}`}
                mine={i % 2 === 0}
                messageText={body}
              >
                <span>{body}</span>
                <MessageMeta ts={Date.UTC(2026, 9, 28, 22, i)} status={null} />
              </ChatMessageRow>
            )
          })
        ) : (
          <li>Loading messages…</li>
        )}
      </ol>
      {error ? <p role="alert">{error}</p> : null}
      <ChatComposer
        roomId={roomId}
        text={text}
        sending={sending}
        imagesOnly
        onChange={draft.setText}
        onPick={(files) => draft.setStaged((old) => [...old, ...files])}
        hasAttachments={staged.length > 0}
        attachmentCount={staged.length}
        attachments={
          staged.length ? (
            <StagedChatImages
              files={staged}
              disabled={sending}
              onRemove={(index) => draft.setStaged((old) => old.filter((_, i) => i !== index))}
            />
          ) : undefined
        }
        onSubmit={async (event) => {
          event.preventDefault()
          if (draft.sendLock.current) return
          draft.sendLock.current = true
          draft.setSending(true)
          draft.setError(null)
          await new Promise((resolve) => setTimeout(resolve, 1500))
          if (text === 'Fail this send')
            draft.setError('Could not send. Your draft is still here; press Send to retry.')
          else {
            draft.setText('')
            draft.setStaged([])
          }
          draft.sendLock.current = false
          draft.setSending(false)
        }}
      />
    </>
  )
}
function DraftNavigation() {
  const [client] = useState(() => ({}))
  const [roomId, setRoomId] = useState('Steve')
  return (
    <div className="mx-auto flex h-[100dvh] max-w-3xl flex-col gap-3 p-3">
      <nav aria-label="Conversations" className="flex gap-3">
        {['Steve', 'Nova'].map((name) => (
          <button
            key={name}
            className="heard-glass-action min-h-11 px-4"
            aria-current={roomId === name ? 'page' : undefined}
            onClick={() => setRoomId(name)}
          >
            {name}
          </button>
        ))}
      </nav>
      <h1 className="text-lg font-semibold">{roomId}</h1>
      <Conversation key={roomId} client={client} roomId={roomId} />
    </div>
  )
}
const meta = { title: 'Heard/Chat drafts', component: DraftNavigation } satisfies Meta<
  typeof DraftNavigation
>
export default meta
type Story = StoryObj<typeof meta>
export const SwitchConversations: Story = {}
