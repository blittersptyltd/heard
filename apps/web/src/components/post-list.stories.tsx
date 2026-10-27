import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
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
