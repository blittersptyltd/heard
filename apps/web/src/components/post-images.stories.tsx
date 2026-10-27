import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { expect, userEvent, within } from 'storybook/test'
import { PhotoViewerDialog } from './post-images'

function PhotoExample() {
  const [open, setOpen] = useState(false)
  return (
    <main className="p-4">
      <button className="min-h-11 rounded-full border px-4" onClick={() => setOpen(true)}>
        Enlarge photo
      </button>
      {open && (
        <PhotoViewerDialog label="Full-size photo" onClose={() => setOpen(false)}>
          <svg
            role="img"
            aria-label="Mountains at sunset"
            viewBox="0 0 1200 1600"
            className="h-full w-full"
          >
            <rect width="1200" height="1600" fill="#dfc4aa" />
            <circle cx="850" cy="430" r="160" fill="#faf2da" />
            <path d="M0 1100 450 530 1200 1350V1600H0Z" fill="#526d79" />
            <path d="M0 1450 800 750 1200 1200V1600H0Z" fill="#253b48" />
          </svg>
        </PhotoViewerDialog>
      )}
    </main>
  )
}

const meta = {
  title: 'Heard/Post photos',
  component: PhotoExample,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof PhotoExample>
export default meta
type Story = StoryObj<typeof meta>

export const Phone: Story = {
  globals: { viewport: { value: 'phone', isRotated: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const open = canvas.getByRole('button', { name: 'Enlarge photo' })
    await userEvent.click(open)
    const dialog = canvas.getByRole('dialog', { name: 'Full-size photo' })
    await expect(within(dialog).getByRole('button', { name: 'Close photo' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(open).toHaveFocus()
    await userEvent.click(open)
  },
}
export const Dark: Story = { ...Phone, globals: { ...Phone.globals, theme: 'dark' } }
export const Tablet: Story = {
  ...Phone,
  globals: { viewport: { value: 'tablet', isRotated: false } },
}
export const Desktop: Story = {
  ...Phone,
  globals: { viewport: { value: 'desktop', isRotated: false } },
}
