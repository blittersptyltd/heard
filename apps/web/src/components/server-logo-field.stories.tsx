import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ServerLogoField } from './server-logo-field'

function LogoExample({ initialLogo = '' }: { initialLogo?: string }) {
  const [logo, setLogo] = useState(initialLogo)
  const [, setBusy] = useState(false)
  return (
    <div className="mx-auto max-w-sm p-3">
      <ServerLogoField logo={logo} onChange={setLogo} onBusy={setBusy} />
    </div>
  )
}

export default { title: 'Heard/Admin/Server logo', component: LogoExample } satisfies Meta<
  typeof LogoExample
>
export const Empty: StoryObj<typeof LogoExample> = {}
export const Selected: StoryObj<typeof LogoExample> = { args: { initialLogo: '/icon-192.png' } }
