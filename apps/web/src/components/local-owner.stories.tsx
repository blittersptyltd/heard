import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { OwnerSetup, OwnerLogin } from './local-owner'

export default { title: 'Heard/Admin/First run', component: OwnerLogin } satisfies Meta<
  typeof OwnerLogin
>
export const SignIn: StoryObj<typeof OwnerLogin> = {}
export const PrivateLinkRequired: StoryObj<typeof OwnerSetup> = {
  render: () => <OwnerSetup domain="example.org" local={false} />,
}
