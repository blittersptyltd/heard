import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { CommentRow } from './post-list'

/**
 * The post focus column (BLI-1726) has no frame, "Post" label or Close button of its own: the
 * focused post card is the column. Selecting the highlighted card again closes it, and so does
 * Escape. Below 1024px posts expand inline instead, so there is no column to close.
 */
const POSTS = [
  'Today I choose the end result of being at peace and loving my home and my family.',
  'Absolutely devastating news 😢',
  'Updated my bio',
  'Company all hands and after work drinks at Jackson’s.',
]

function Focus({ initiallyOpen }: { initiallyOpen: boolean }) {
  const [selected, setSelected] = useState<number | null>(initiallyOpen ? 0 : null)
  const open = selected !== null
  return (
    <div className="p-4">
      <div className={`post-layout home-presentation ${open ? 'has-focus' : ''}`}>
        <ol className="grid grid-cols-2 gap-3" aria-label="Posts">
          {POSTS.map((body, i) => (
            <li key={i}>
              <button
                type="button"
                aria-expanded={selected === i}
                aria-controls={selected === i ? 'post-focus' : undefined}
                aria-label={`${selected === i ? 'Close' : 'Open'} post: ${body}`}
                onClick={() => setSelected(selected === i ? null : i)}
                className={`post-tile text-tile block h-40 w-full p-4 text-left ${selected === i ? 'outline-2 outline-indigo-500' : ''}`}
              >
                {body}
              </button>
            </li>
          ))}
        </ol>
        {open ? (
          <section id="post-focus" aria-label="Post details" className="post-focus">
            <article
              data-testid="focused-post"
              className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-950"
            >
              <p className="font-semibold">Brad Down</p>
              <p className="mt-2 text-sm">{POSTS[selected]}</p>
              <div className="mt-4 space-y-3">
                <CommentRow
                  author={<span className="text-sm font-semibold">Kirra Walsh</span>}
                  body="Standing dead still on a rock in a raging river, choosing peace. Respect."
                />
                <CommentRow
                  author={<span className="text-sm font-semibold">Tilly Hargreaves</span>}
                  body="Peace at home and loving your people is the real luxury, angel."
                />
              </div>
              <label className="mt-3 block">
                <span className="sr-only">Add a comment</span>
                <input
                  className="h-11 w-full rounded-full border border-gray-300 bg-transparent px-4 dark:border-gray-700"
                  placeholder="Add a comment"
                />
              </label>
            </article>
          </section>
        ) : null}
      </div>
    </div>
  )
}

const meta = {
  title: 'Heard/Post focus column',
  component: Focus,
  args: { initiallyOpen: true },
} satisfies Meta<typeof Focus>
export default meta
type Story = StoryObj<typeof meta>

export const Desktop: Story = { globals: { viewport: { value: 'desktop' } } }
export const DesktopDark: Story = { globals: { viewport: { value: 'desktop' }, theme: 'dark' } }
export const Laptop: Story = { globals: { viewport: { value: 'laptop' } } }
export const Closed: Story = {
  args: { initiallyOpen: false },
  globals: { viewport: { value: 'desktop' } },
}
