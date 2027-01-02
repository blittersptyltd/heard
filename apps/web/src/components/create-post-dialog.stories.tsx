import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { CreatePostDialog } from './create-post-dialog'

const meta = {
  title: 'Heard/Card posting',
  component: CreatePostDialog,
  parameters: { layout: 'padded' },
  render: (args) => (
    <section className="profile-tile !aspect-auto max-w-sm">
      <h2 className="mb-4 text-xl font-semibold">{args.context}</h2>
      <CreatePostDialog {...args} />
    </section>
  ),
} satisfies Meta<typeof CreatePostDialog>
export default meta
type Story = StoryObj<typeof meta>

export const Profile: Story = {
  args: {
    context: 'Your profile',
    children: (close) => (
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault()
          close()
        }}
      >
        <textarea
          aria-label="Share something"
          placeholder="Share something"
          className="w-full rounded-lg border p-3 text-base"
          rows={4}
        />
        <p className="text-sm text-gray-500">Layout preview. Nothing is published.</p>
        <button className="min-h-11 rounded-full border px-4" type="submit">
          Post
        </button>
      </form>
    ),
  },
}
export const Group: Story = {
  args: { ...Profile.args, context: 'Mountain Bikers · Group members' },
}
export const LongGroupName: Story = {
  args: {
    ...Profile.args,
    context: 'The weekend mountain biking and outdoor photography community · Group members',
  },
  globals: { viewport: { value: 'phone', isRotated: false } },
}
export const Dark: Story = { ...Group, globals: { theme: 'dark' } }

export const HeaderAction: Story = {
  args: { ...Profile.args, context: 'Mountain Bikers · Community members', hideTrigger: true },
  render: function HeaderComposer(args) {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button onClick={() => setOpen(true)}>Header post action</button>
        <CreatePostDialog {...args} openRequested={open} onRequestClose={() => setOpen(false)} />
      </>
    )
  },
}
