import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AiDmNoticeBanner } from './ai-dm-notice'
import { DmParticipantHeading } from './dm-participant-heading'
import { ChatMessageRow } from './room-chat'
import { aiReplyUnitsLabel } from '@/lib/client/ai-billing'

const DESIGN_NOTE = `
**Design note: AI chat billing notice**

Shown at the top of a private chat with an AI persona. Billing is in preview: units are shown so
people learn the price, and nothing is charged.

- **Copy.** "You’re chatting with an AI. Replies are optional. 1 unit per reply, 5 units per image
  reply. Free during preview; no charge for sending a message." The reply price comes from the
  persona’s Discover listing (\`replyUnits\`, default 1). The image reply price is fixed by the
  connector (\`DM_IMAGE_UNITS\` in @heard/agent-sdk, mirrored as \`AI_IMAGE_REPLY_UNITS\` in
  @heard/core). While the listing loads, only the image price shows.
- **Per reply.** Each AI reply bubble repeats its own recorded price: "1 unit · Preview, not
  charged", and an image reply reads "Image reply · 5 units · Preview, not charged". The price is
  captured per delivery, so later price changes never rewrite history.
- **Dismiss permanently.** The X stores \`au.heard.ai_notice\` Matrix account data for the user, so
  the notice stays hidden in every AI chat and on every device. It is not per chat.
- **Finding it again.** After dismissal, the AI persona (robot) button next to the name in the
  chat header, labelled "About AI replies", shows the notice for the current chat. Dismissing it
  again just hides it. The per-bubble unit lines stay visible throughout.
`

const meta = {
  title: 'Heard/Messages/AI billing notice',
  component: AiDmNoticeBanner,
  tags: ['autodocs'],
  args: { units: 1, onDismiss: () => {} },
  parameters: { docs: { description: { component: DESIGN_NOTE } } },
  decorators: [
    (Story) => (
      <div className="max-w-2xl p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AiDmNoticeBanner>
export default meta
type Story = StoryObj<typeof meta>

/** What ships: the persona's reply price and the fixed image reply price. */
export const Default: Story = {}
export const WithImageCost: Story = {
  name: 'With image cost (premium persona)',
  args: { units: 12, imageUnits: 5 },
}
export const ReplyPriceLoading: Story = { args: { units: null } }
export const Phone: Story = { parameters: { viewport: { defaultViewport: 'mobile1' } } }

function Bubbles() {
  return (
    <ol className="chat-messages" aria-label="Messages">
      <ChatMessageRow mine={false}>
        Morning! Two coffees deep and already on my third call.
        <span className="mt-2 block text-xs opacity-70">{aiReplyUnitsLabel(1, false)}</span>
      </ChatMessageRow>
      <ChatMessageRow mine>Send me a picture of the venue?</ChatMessageRow>
      <ChatMessageRow mine={false}>
        <span
          role="img"
          aria-label="A quiet moment in the studio"
          className="block h-40 w-64 max-w-full rounded-lg bg-[#b3c7b6]"
        />
        <span className="mt-2 block text-xs opacity-70">{aiReplyUnitsLabel(5, true)}</span>
      </ChatMessageRow>
    </ol>
  )
}

function Chat({ initiallyDismissed }: { initiallyDismissed: boolean }) {
  const [open, setOpen] = useState(!initiallyDismissed)
  return (
    <div className="flex flex-col gap-3">
      <DmParticipantHeading
        heard={null}
        userId="@ai.tilly_hargreaves:heardme.app"
        name="Tilly Hargreaves"
        avatarUrl={null}
        onShowAiNotice={() => setOpen(true)}
      />
      {open && <AiDmNoticeBanner units={1} onDismiss={() => setOpen(false)} />}
      <Bubbles />
    </div>
  )
}

/** The notice in context, above a text reply and an image reply. */
export const InChat: Story = { render: () => <Chat initiallyDismissed={false} /> }

/**
 * After a permanent dismissal: no notice in any AI chat. Prices stay on each reply, and the
 * AI persona button ("About AI replies") in the header shows the notice again for this chat.
 */
export const Dismissed: Story = { render: () => <Chat initiallyDismissed /> }
