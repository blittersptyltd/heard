import { useRef, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { EmojiPicker } from './emoji-picker'
import { ChatComposer } from './room-chat'

/**
 * Emoji picker: a quiet 44px "Add emoji" button beside the text field. Picking replaces the
 * selection (or inserts at the cursor) and returns focus to the field; Escape or a tap outside
 * closes it. A curated set in five groups, plus the recently used ones (kept on this device).
 */
function PostComposerExample({ open = false }: { open?: boolean }) {
  const field = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState('Track day this weekend ')
  return (
    <section className="profile-tile !aspect-auto max-w-md">
      <h2 className="mb-4 text-xl font-semibold">Create a post</h2>
      <form
        className="relative rounded-lg border border-gray-200 p-3 dark:border-gray-800"
        onSubmit={(event) => event.preventDefault()}
      >
        <textarea
          ref={field}
          aria-label="Share something"
          placeholder="Share something"
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={3}
          className="w-full resize-none bg-transparent text-base outline-none"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="inline-flex h-10 items-center rounded-full border border-gray-300 px-3 text-sm dark:border-gray-700">
            Photo or video
          </span>
          <EmojiPicker
            target={field}
            value={text}
            onChange={setText}
            placement="below"
            align="start"
            defaultOpen={open}
          />
          <button
            type="submit"
            className="ml-auto h-10 rounded-full bg-gray-900 px-5 text-sm font-medium text-white dark:bg-white dark:text-gray-900"
          >
            Post
          </button>
        </div>
      </form>
    </section>
  )
}

function CommentExample({ open = false }: { open?: boolean }) {
  const field = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('Love this ')
  return (
    <div className="mx-auto max-w-md pt-96">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <input
            ref={field}
            aria-label="Add a comment"
            placeholder="Add a comment"
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="h-11 w-full min-w-0 rounded-full border border-gray-300 bg-white py-0 pr-11 pl-3 text-base dark:border-gray-700 dark:bg-gray-900"
          />
          <EmojiPicker
            target={field}
            value={text}
            onChange={setText}
            className="!absolute top-0 right-0"
            defaultOpen={open}
          />
        </div>
        <button type="button" className="h-11 rounded-full bg-gray-900 px-4 text-white">
          Reply
        </button>
      </div>
    </div>
  )
}

function ChatExample() {
  const [text, setText] = useState('See you there 🏁')
  return (
    <div className="mx-auto flex max-w-xl flex-col pt-96">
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
      />
    </div>
  )
}

function Gallery({ open }: { open?: boolean }) {
  return (
    <div className="space-y-8 p-4">
      <PostComposerExample open={open} />
      <CommentExample />
      <ChatExample />
    </div>
  )
}

const meta = {
  title: 'Heard/Emoji picker',
  component: Gallery,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Gallery>
export default meta
type Story = StoryObj<typeof meta>

export const Composers: Story = {}
export const PostComposerOpen: Story = { args: { open: true } }
export const PostComposerOpenDark: Story = { args: { open: true }, globals: { theme: 'dark' } }
export const PostComposerOpenPhone: Story = {
  args: { open: true },
  globals: { viewport: { value: 'phone' } },
}
export const CommentOpen: Story = {
  render: () => (
    <div className="p-4">
      <CommentExample open />
    </div>
  ),
}
export const CommentOpenPhoneDark: Story = {
  ...CommentOpen,
  globals: { viewport: { value: 'phone' }, theme: 'dark' },
}
