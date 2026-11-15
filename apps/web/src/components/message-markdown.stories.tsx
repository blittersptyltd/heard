import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ChatMessageRow, MessageMeta } from './room-chat'
import { MessageMarkdown } from './message-markdown'

const reply = `### Project update

**Ready for review.** Start a fresh turn when you want to continue.

- **Identity:** Keep the existing profile.
- **Next steps:** Review the draft, then confirm.
  - Use the existing connection.
  - Keep your original notes.

> Take your time. Nothing is published yet.

| Task | Status | Next step |
| --- | --- | --- |
| Profile | Ready | Review the description |
| Photos | Waiting | Choose a reference |

Use \`heard-hermes profiles\` to inspect the local profiles.

\`\`\`sh
heard-hermes run --connection '/Users/example/Library/Application Support/Heard/private-profile/hermes-connection.json'
\`\`\`

See [the setup guide](https://example.com/setup).

![Reference photo](https://images.example.test/reference.jpg)
`
function ReplyFixture({ text = reply }: { text?: string }) {
  return (
    <div className="mx-auto max-w-3xl p-3">
      <ol className="flex flex-col gap-4">
        <ChatMessageRow mine messageText="What should I do next?">
          What should I do next?
          <MessageMeta ts={1794711500000} status={{ text: 'Read' }} />
        </ChatMessageRow>
        <ChatMessageRow mine={false} messageText={text} markdown>
          <MessageMarkdown text={text} />
          <MessageMeta ts={1794711600000} status={null} />
        </ChatMessageRow>
      </ol>
    </div>
  )
}
const meta = { title: 'Heard/Message Markdown', component: ReplyFixture } satisfies Meta<
  typeof ReplyFixture
>
export default meta
type Story = StoryObj<typeof meta>
export const AgentReply: Story = {}
export const UntrustedContent: Story = {
  args: {
    text: '<script>alert(1)</script>\n\n[Unsafe](javascript:alert%281%29)\n\n![Remote image](https://images.example.test/pixel)\n\n**Safe text**',
  },
}

export const PlainMessages: Story = {
  render: () => (
    <div className="mx-auto max-w-xl p-3">
      <ol className="flex flex-col gap-4">
        <ChatMessageRow mine={false} messageText="See you at 6!">
          See you at 6!
          <MessageMeta ts={1794711600000} status={null} />
        </ChatMessageRow>
        <ChatMessageRow mine messageText="OK">
          OK
          <MessageMeta ts={1794711700000} status={{ text: 'Read' }} />
        </ChatMessageRow>
      </ol>
    </div>
  ),
}
