import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AppHeader } from './app-header'

/**
 * The main app header. heard operators get a cog right beside the logo, "Heard Operations",
 * that opens heard admin; nobody else sees it. On phones the section links move to the bottom
 * bar, and the logo, cog and avatar stay in the top row.
 *
 * The active section is a slim pill that hugs its label (32px tall on desktop, 30px in the phone
 * bar) inside the full 44px tap target. On Home and Herds the avatar opens the You panel on phones
 * only; on desktop it always goes to your profile page.
 */
const meta = {
  title: 'Heard/App header',
  component: AppHeader,
  args: {
    heard: null,
    operator: true,
    profile: { userId: '@braddown:heardme.app', displayName: 'Brad Down', avatarUrl: null },
  },
  parameters: {
    nextjs: { navigation: { pathname: '/home' } },
    // Known header issues that predate the cog, tracked separately: the logo link's label repeats
    // the mark's alt text, and "Your profile" doesn't include the visible name.
    a11y: {
      config: {
        rules: [
          { id: 'image-redundant-alt', enabled: false },
          { id: 'label-content-name-mismatch', enabled: false },
        ],
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AppHeader>
export default meta
type Story = StoryObj<typeof meta>

const desktop = { viewport: { value: 'desktop' } }
const phone = { viewport: { value: 'phone' } }

export const Operator: Story = { globals: desktop }
export const OperatorDark: Story = { globals: { ...desktop, theme: 'dark' } }
export const OperatorPhone: Story = { globals: phone }
export const OperatorPhoneDark: Story = { globals: { ...phone, theme: 'dark' } }
/** Everyone else: no cog. */
export const Member: Story = { args: { operator: false }, globals: desktop }
export const MemberPhone: Story = { args: { operator: false }, globals: phone }
