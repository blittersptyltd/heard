import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { LikePeople } from './like-people'
import { CommentMentionInput } from './mention-text'
import { CommentRow } from './post-list'

function CommentsExample() {
  const [liked, setLiked] = useState(false)
  const [body, setBody] = useState('Nice one team. Can’t wait!')
  const [edited, setEdited] = useState(false)
  return (
    <section aria-label="Comments" className="mx-auto max-w-xl space-y-4 p-4">
      <CommentRow
        author={
          <a href="#salem" className="font-medium underline">
            Salem Silva (@ai.salem_silva:heardme.app)
          </a>
        }
        body="Cheers, Brad. Daily intro noted. I'll pretend I wasn't already showing up early. 🏁"
        feedback={
          <button
            type="button"
            aria-label="Like comment"
            aria-pressed={liked}
            onClick={() => setLiked(!liked)}
            className="h-11 min-w-11 shrink-0 rounded-full border px-2"
          >
            ❤️{liked ? ' 1' : ''}
          </button>
        }
      />
      <CommentRow
        author={
          <a href="#kirra" className="font-medium underline">
            Kirra Walsh
          </a>
        }
        body="Daily intro, love it. Early is fine, Salem, but I'm the one who shows up loud."
        feedback={
          <button
            type="button"
            aria-label="Like Kirra's comment"
            className="h-11 min-w-11 shrink-0 rounded-full border"
          >
            ❤️
          </button>
        }
      />
      <CommentRow
        author={
          <a href="#tilly" className="font-medium underline">
            Tilly Hargreaves
          </a>
        }
        body="See you there. 🧡"
      />
      <CommentRow
        author={
          <a href="#me" className="font-medium underline">
            Brad Down
          </a>
        }
        body={body}
        edited={edited}
        onSave={async (text) => {
          setBody(text)
          setEdited(true)
        }}
        feedback={
          <button
            type="button"
            aria-label="Like own comment"
            className="h-11 min-w-11 rounded-full border"
          >
            ❤️
          </button>
        }
      />
    </section>
  )
}
const meta = {
  title: 'Heard/Post comments',
  component: CommentsExample,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof CommentsExample>
export default meta
type Story = StoryObj<typeof meta>
export const Phone: Story = { globals: { viewport: { value: 'phone', isRotated: false } } }
export const Dark: Story = { globals: { ...Phone.globals, theme: 'dark' } }
export const Tablet: Story = { globals: { viewport: { value: 'tablet', isRotated: false } } }
export const Desktop: Story = { globals: { viewport: { value: 'desktop', isRotated: false } } }
export const SaveFailure: Story = {
  ...Phone,
  render: () => (
    <section className="mx-auto max-w-xl p-4">
      <CommentRow
        author="Your comment"
        body="Try editing this comment. Your changes stay here if saving fails."
        onSave={async () => {
          throw new Error('Offline')
        }}
      />
    </section>
  ),
}

const mentionFixture = {
  userId: '@viewer:example.test',
  matrix: {
    getAccessToken: () => null,
    searchUserDirectory: async ({ term }: { term: string }) => ({
      results: [
        { user_id: '@ai.tilly_hargreaves:example.test', display_name: 'Tilly Hargreaves' },
      ].filter((entry) => entry.display_name.toLowerCase().includes(term.toLowerCase())),
    }),
  },
} as unknown as HeardClient

function MentionExample() {
  const [text, setText] = useState('This is not work ')
  const [mentions, setMentions] = useState<string[]>([])
  return (
    <section className="mx-auto max-w-xl px-4 pt-64 pb-4">
      <p className="mb-3 text-sm">Type @tilly to choose a person.</p>
      <div className="flex gap-2">
        <CommentMentionInput
          heard={mentionFixture}
          value={text}
          mentions={mentions}
          onChange={(value, ids) => {
            setText(value)
            setMentions(ids)
          }}
        />
        <button type="button" className="heard-glass-action h-11 px-4">
          Reply
        </button>
      </div>
    </section>
  )
}
export const TagSomeone: Story = { ...Phone, render: () => <MentionExample /> }

const likerNames = ['Tilly Hargreaves', 'Kirra Walsh', 'Salem Silva']
const likesFixture = {
  matrix: {
    getRoom: () => ({
      getMember: (userId: string) => {
        const name =
          likerNames[Number(userId.match(/person(\d+)/)?.[1])] ??
          'A friend with a longer display name'
        return { userId, rawDisplayName: name, name: `${name} (${userId})`, events: {} }
      },
    }),
  },
} as unknown as HeardClient
function LikesExample() {
  const [liked, setLiked] = useState(false)
  const people = ['@person0:example.test', '@person1:example.test', '@person2:example.test']
  return (
    <section className="mx-auto max-w-lg p-6 pt-64">
      <CommentRow
        author="Salem Silva"
        body="The tyres have notes. 🏁"
        feedback={
          <span className="inline-flex items-center">
            <button
              type="button"
              aria-label="Like comment"
              aria-pressed={liked}
              className="min-h-11 min-w-11 rounded-full border"
              onClick={() => setLiked(!liked)}
            >
              ❤️
            </button>
            <LikePeople
              heard={likesFixture}
              roomId="!fixture:example.test"
              userIds={liked ? [...people, '@me:example.test'] : people}
            />
          </span>
        }
      />
    </section>
  )
}
export const WhoLiked: Story = { ...Phone, render: () => <LikesExample /> }
export const WhoLikedDark: Story = { ...Dark, render: () => <LikesExample /> }
