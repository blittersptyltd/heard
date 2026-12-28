import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { OwnerSetup, OwnerLogin, OwnerLoginForm } from './local-owner'

export default { title: 'Heard/Admin/First run', component: OwnerLogin } satisfies Meta<
  typeof OwnerLogin
>
export const SignIn: StoryObj<typeof OwnerLogin> = {}
export const PrivateLinkRequired: StoryObj<typeof OwnerSetup> = {
  render: () => <OwnerSetup domain="example.org" local={false} />,
}

const codeProps = {
  busy: false,
  login: 'owner@example.org',
  error: '',
  onSubmit: (event: React.FormEvent) => event.preventDefault(),
  onSwitch: () => {},
  onBack: () => {},
}
export const Authenticator: StoryObj = {
  render: () => <OwnerLoginForm {...codeProps} step="authenticator" />,
}
export const Recovery: StoryObj = {
  render: () => <OwnerLoginForm {...codeProps} step="recovery" />,
}
export const CodeError: StoryObj = {
  render: () => (
    <OwnerLoginForm
      {...codeProps}
      step="authenticator"
      error="That code is incorrect, expired or already used. Enter a fresh code from Heard Admin."
    />
  ),
}
