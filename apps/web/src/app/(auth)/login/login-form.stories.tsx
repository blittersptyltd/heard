import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import LoginForm from './login-form'

const meta = { title: 'Heard/Login', component: LoginForm, args: { openId: true } } satisfies Meta<
  typeof LoginForm
>
export default meta
type Story = StoryObj<typeof meta>
export const OpenId: Story = {}
export const LocalOnly: Story = { args: { openId: false } }
