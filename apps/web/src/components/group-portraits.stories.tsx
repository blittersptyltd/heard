import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AiTag } from './ai-tag'
import { DropHint } from './drop-hint'
import { PhotoPicker } from './photo-picker'
import { CommentPhotoTray, CommentRow } from './post-list'
import {
  ChatComposer,
  ChatMessageRow,
  MessageMeta,
  SenderName,
  SenderPortrait,
  senderRuns,
} from './room-chat'

/**
 * Group chat portraits and drop-to-attach (BLI-1724). Incoming group messages carry the sender's
 * small round portrait on the last bubble of a run and their name on the first, so it is clear who
 * is talking; the portrait and name open the person's profile in the column. DMs stay plain.
 * Photos and videos can be dropped or pasted on the message bar, and photos on a comment.
 */
const T = new Date(2026, 9, 31, 9, 0).getTime()
const PICTURE =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#0f766e"/><circle cx="32" cy="25" r="12" fill="#99f6e4"/><path d="M10 60c4-14 40-14 44 0" fill="#99f6e4"/></svg>',
  )

type Line = { sender: string; name: string; text: string; ts: number; ai?: boolean; src?: string }
const ME = '@brad:heard'
const GROUP: Line[] = [
  {
    sender: '@salem:heard',
    name: 'Salem Silva',
    text: 'Who is up for the track day on Sunday?',
    ts: T,
    ai: true,
    src: PICTURE,
  },
  {
    sender: '@salem:heard',
    name: 'Salem Silva',
    text: 'Gates open at 8.',
    ts: T + 30_000,
    ai: true,
    src: PICTURE,
  },
  { sender: '@ann:heard', name: 'Ann Lee', text: 'Count me in.', ts: T + 2 * 60_000 },
  {
    sender: '@ann:heard',
    name: 'Ann Lee',
    text: 'I can drive two people from the station.',
    ts: T + 3 * 60_000,
  },
  { sender: '@ann:heard', name: 'Ann Lee', text: 'Leaving at 7.', ts: T + 3.5 * 60_000 },
  { sender: ME, name: 'Brad', text: "I'll bring the tyre warmers.", ts: T + 4 * 60_000 },
  {
    sender: '@salem:heard',
    name: 'Salem Silva',
    text: 'Perfect.',
    ts: T + 5 * 60_000,
    ai: true,
    src: PICTURE,
  },
]

function Thread({ kind, dragging }: { kind: 'group' | 'dm'; dragging: boolean }) {
  const [text, setText] = useState('')
  const [opened, setOpened] = useState<string | null>(null)
  const lines =
    kind === 'group' ? GROUP : GROUP.filter((l) => l.sender === ME || l.sender === '@ann:heard')
  const runs = senderRuns(lines)
  return (
    <div className="mx-auto flex h-[100dvh] max-w-2xl flex-col p-4">
      <h1 className="mb-2 text-lg font-semibold">{kind === 'group' ? 'Crew' : 'Ann Lee'}</h1>
      <ol className="chat-messages" aria-label="Messages">
        {lines.map((line, i) => {
          const run = runs[i]!
          const mine = line.sender === ME
          const group = kind === 'group' && !mine
          return (
            <ChatMessageRow
              key={i}
              mine={mine}
              continues={!run.first}
              portrait={
                group ? (
                  run.last ? (
                    <SenderPortrait
                      heard={null}
                      userId={line.sender}
                      name={line.name}
                      mxc={null}
                      src={line.src}
                      onOpen={setOpened}
                    />
                  ) : (
                    'spacer'
                  )
                ) : undefined
              }
            >
              {group && run.first ? (
                <SenderName
                  userId={line.sender}
                  name={line.name}
                  badge={line.ai ? <AiTag testId="agent-badge" /> : null}
                  onOpen={setOpened}
                />
              ) : null}
              {line.text}
              {run.last ? <MessageMeta ts={line.ts} status={null} /> : null}
            </ChatMessageRow>
          )
        })}
      </ol>
      <p role="status" className="text-sm text-gray-600 dark:text-gray-300">
        {opened ? `Opened profile: ${opened}` : ''}
      </p>
      <ChatComposer
        roomId="story"
        text={text}
        sending={false}
        onChange={setText}
        onSubmit={(event) => {
          event.preventDefault()
          setText('')
        }}
        onPick={() => {}}
        dragging={dragging}
      />
    </div>
  )
}

const meta = {
  title: 'Heard/Group portraits and drop',
  component: Thread,
  args: { kind: 'group', dragging: false },
} satisfies Meta<typeof Thread>
export default meta
type Story = StoryObj<typeof meta>

const desktop = { viewport: { value: 'desktop' } }
const phone = { viewport: { value: 'phone' } }
const dark = { theme: 'dark' }

/** Portrait on the last bubble of each run, name on the first; a fallback when there is no picture. */
export const GroupPortraits: Story = { globals: desktop }
export const GroupPortraitsDark: Story = { globals: { ...desktop, ...dark } }
export const GroupPortraitsPhone: Story = { globals: phone }
export const GroupPortraitsPhoneDark: Story = { globals: { ...phone, ...dark } }
/** DMs stay without portraits. */
export const DmNoPortraits: Story = { args: { kind: 'dm' }, globals: desktop }
/** Dragging photos over the message bar. */
export const ComposerDrop: Story = { args: { dragging: true }, globals: desktop }
export const ComposerDropDark: Story = {
  args: { dragging: true },
  globals: { ...desktop, ...dark },
}
export const ComposerDropPhone: Story = { args: { dragging: true }, globals: phone }
export const ComposerDropPhoneDark: Story = {
  args: { dragging: true },
  globals: { ...phone, ...dark },
}

function CommentDrop({ dragging, photos }: { dragging: boolean; photos: number }) {
  const [tray, setTray] = useState(Array.from({ length: photos }, () => PICTURE))
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <CommentRow
        author={<span className="text-sm font-semibold">Ann Lee</span>}
        body=""
        renderedBody={null}
        attachment={
          <div className="mt-1 max-w-60" data-testid="comment-image">
            {/* eslint-disable-next-line @next/next/no-img-element -- story picture */}
            <img
              src={PICTURE}
              alt="Photo from Ann Lee"
              className="w-full rounded-lg object-cover"
            />
          </div>
        }
      />
      <form
        aria-label="Add a comment"
        className={`drop-target flex flex-wrap gap-2 rounded-2xl ${dragging ? 'is-dragging' : ''}`}
        onSubmit={(event) => event.preventDefault()}
      >
        <DropHint active={dragging} label="Drop to add photos" />
        <CommentPhotoTray
          previews={tray}
          names={tray.map((_, i) => `track-${i + 1}.jpg`)}
          onRemove={(index) => setTray((t) => t.filter((_, i) => i !== index))}
        />
        <label className="min-w-0 flex-1">
          <span className="sr-only">Write a comment</span>
          <input
            className="h-11 w-full rounded-full border border-gray-300 bg-transparent px-4 text-base dark:border-gray-700"
            placeholder="Write a comment"
          />
        </label>
        <PhotoPicker id="story-comment-photo" compact multiple onPick={() => {}} />
        <button
          type="submit"
          className="h-11 rounded-full bg-gray-900 px-4 text-base text-white dark:bg-white dark:text-gray-900"
        >
          Reply
        </button>
      </form>
    </div>
  )
}

export const CommentDropZone: StoryObj<typeof CommentDrop> = {
  render: (args) => <CommentDrop {...args} />,
  args: { dragging: true, photos: 0 },
  globals: desktop,
}
export const CommentDropZonePhoneDark: StoryObj<typeof CommentDrop> = {
  render: (args) => <CommentDrop {...args} />,
  args: { dragging: true, photos: 0 },
  globals: { ...phone, ...dark },
}
/** Dropped or pasted photos wait in a tray until Reply; each can be removed. */
export const CommentPhotosReady: StoryObj<typeof CommentDrop> = {
  render: (args) => <CommentDrop {...args} />,
  args: { dragging: false, photos: 2 },
  globals: desktop,
}
export const CommentPhotosReadyDark: StoryObj<typeof CommentDrop> = {
  render: (args) => <CommentDrop {...args} />,
  args: { dragging: false, photos: 2 },
  globals: { ...desktop, ...dark },
}
export const CommentPhotosReadyPhone: StoryObj<typeof CommentDrop> = {
  render: (args) => <CommentDrop {...args} />,
  args: { dragging: false, photos: 2 },
  globals: phone,
}
