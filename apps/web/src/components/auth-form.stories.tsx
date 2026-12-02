import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AuthShell, Field, PrimaryButton } from './auth-form'

const meta = {
  title: 'Heard/Auth shell',
  component: AuthShell,
  args: {
    title: 'Log in',
    hideTitle: true,
    children: (
      <form className="space-y-5" onSubmit={(event) => event.preventDefault()}>
        <Field id="username" label="Username or email" value="" onChange={() => {}} />
        <Field id="password" label="Password" type="password" value="" onChange={() => {}} />
        <PrimaryButton>Log in</PrimaryButton>
      </form>
    ),
  },
} satisfies Meta<typeof AuthShell>
export default meta
type Story = StoryObj<typeof meta>
export const Login: Story = {}
export const AdminLogin: Story = {
  args: {
    title: 'heard admin',
    brand: 'heard admin',
    children: <PrimaryButton>Sign in with Cloudflare</PrimaryButton>,
  },
}
export const Introduction: Story = {
  args: {
    title: 'Request an invite',
    hideTitle: false,
    intro: 'Join Heard to share with your people.',
  },
}
