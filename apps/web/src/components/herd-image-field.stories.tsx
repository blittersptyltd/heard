import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { HerdImageField } from './herd-image-field'

const landscape = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#d9dfd3"/><circle cx="360" cy="135" r="54" fill="#e2c190"/><path d="M0 450L180 130L330 450M200 512L380 240L512 450V512" fill="#4c655b"/></svg>')}`
function Preview({ fail = false }: { fail?: boolean }) {
  const [hasImage, setHasImage] = useState(true)
  return (
    <div className="mx-auto max-w-xl p-5">
      <HerdImageField
        image={landscape}
        hasImage={hasImage}
        onRemove={() => setHasImage(false)}
        onImage={async () => {
          if (fail) throw new Error('Fixture upload failure')
          setHasImage(true)
        }}
      >
        <label className="block text-sm">
          Community name
          <input
            defaultValue="Mountain Bikers"
            className="mt-2 w-full rounded-lg border bg-transparent p-3 text-base"
          />
        </label>
      </HerdImageField>
    </div>
  )
}
const meta = {
  id: 'heard-herd-image',
  title: 'Heard/Community image',
  component: Preview,
} satisfies Meta<typeof Preview>
export default meta
type Story = StoryObj<typeof meta>
export const Existing: Story = {}
export const UploadFailure: Story = { args: { fail: true } }
