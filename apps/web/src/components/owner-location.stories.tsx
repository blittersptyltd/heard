import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { OwnerMobileField, ServerCountryField } from './owner-location'

function LocationExample({
  initialCountry = '',
  initialMobile = '',
}: {
  initialCountry?: string
  initialMobile?: string
}) {
  const [country, setCountry] = useState(initialCountry)
  const [mobile, setMobile] = useState(initialMobile)
  return (
    <div className="mx-auto max-w-md space-y-4 p-6">
      <ServerCountryField country={country} onChange={setCountry} />
      {country && (
        <OwnerMobileField country={country} value={mobile} onChange={setMobile} invalid={false} />
      )}
    </div>
  )
}

const meta = { title: 'Heard/Admin/Setup location', component: LocationExample } satisfies Meta<
  typeof LocationExample
>
export default meta
type Story = StoryObj<typeof meta>
export const ChooseCountry: Story = {}
export const LocalNumber: Story = { args: { initialCountry: 'AU', initialMobile: '0412345678' } }
export const InternationalNumber: Story = {
  args: { initialCountry: 'AU', initialMobile: '+12025550123' },
}
export const InvalidNumber: Story = { args: { initialCountry: 'AU', initialMobile: '123' } }
