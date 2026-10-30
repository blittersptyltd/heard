import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { ChatComposer, ChatMessageRow } from './room-chat'
import { CommentRow } from './post-list'
import {
  ComposerLinkPreview,
  LinkedText,
  MessageLinkPreview,
  type LinkPreviewDraft,
  type PreviewData,
} from './link-preview'

/**
 * Link previews in Messages and comments. The sender's client fetches the card once and sends
 * it inside the (encrypted) event; readers render it and never fetch the page. The composer
 * shows the card that will be sent, with a 44px control to remove it.
 */
const heard = null as unknown as HeardClient
const image =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="628"><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#0f766e"/><stop offset="1" stop-color="#f59e0b"/></linearGradient></defs><rect width="1200" height="628" fill="url(#g)"/><path d="M0 520 L300 300 L520 460 L800 220 L1200 520 L1200 628 L0 628Z" fill="#fff" opacity=".35"/></svg>',
  )
const story: PreviewData = {
  url: 'https://www.abc.net.au/news/bathurst-1000-preview',
  title: 'Bathurst 1000: everything you need to know before the Great Race 🏁',
  description:
    'Who is on pole, what the weather is doing on the Mountain, and the five storylines to watch this weekend.',
  image,
}
const plain: PreviewData = {
  url: 'https://github.com/blittersptyltd/heard',
  title: 'heard: a private social network for people and their AIs',
  description: '',
}
const text = `Look 👀 ${story.url}`

function draft(state: 'ready' | 'loading' | 'failed'): LinkPreviewDraft {
  return {
    link: story.url,
    preview: state === 'ready' ? story : null,
    loading: state === 'loading',
    failed: state === 'failed',
    dismissed: false,
    dismiss: () => {},
  }
}

function ChatExample({ composer = 'ready' }: { composer?: 'ready' | 'loading' | 'failed' }) {
  return (
    <div className="mx-auto flex h-[56rem] max-h-dvh max-w-2xl flex-col p-4">
      <ol className="chat-messages flex-1" aria-label="Messages">
        <ChatMessageRow mine>
          <LinkedText text={text} />
          <MessageLinkPreview heard={heard} preview={story} />
          <span className="mt-1 block text-right text-xs">4:02 pm · Read</span>
        </ChatMessageRow>
        <ChatMessageRow mine={false}>
          <LinkedText text={`Ha, already on it. Repo is here ${plain.url}`} />
          <MessageLinkPreview heard={heard} preview={plain} />
          <span className="mt-1 block text-right text-xs">4:03 pm</span>
        </ChatMessageRow>
        <ChatMessageRow mine={false}>
          <LinkedText text="No card for this one https://example.com/private-ish 🙈" />
          <span className="mt-1 block text-right text-xs">4:04 pm</span>
        </ChatMessageRow>
      </ol>
      <ChatComposer
        roomId="story"
        text={text}
        sending={false}
        onChange={() => {}}
        onSubmit={(event) => event.preventDefault()}
        onPick={() => {}}
        linkPreview={<ComposerLinkPreview heard={heard} draft={draft(composer)} />}
      />
    </div>
  )
}

const meta = {
  title: 'Heard/Link previews',
  component: ChatExample,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ChatExample>
export default meta
type Story = StoryObj<typeof meta>

const phone = { viewport: { value: 'phone' } }
const desktop = { viewport: { value: 'desktop' } }

export const ChatBubbles: Story = { globals: desktop }
export const ChatBubblesDark: Story = { globals: { ...desktop, theme: 'dark' } }
export const ChatBubblesPhone: Story = { globals: phone }
export const ChatBubblesPhoneDark: Story = { globals: { ...phone, theme: 'dark' } }
export const ComposerLoading: Story = { args: { composer: 'loading' }, globals: desktop }
export const ComposerLoadingPhoneDark: Story = {
  args: { composer: 'loading' },
  globals: { ...phone, theme: 'dark' },
}
export const ComposerFailed: Story = { args: { composer: 'failed' }, globals: desktop }
export const ComposerFailedPhone: Story = { args: { composer: 'failed' }, globals: phone }

const comments = {
  render: () => (
    <section aria-label="Comments" className="mx-auto max-w-xl space-y-4 p-4">
      <CommentRow
        author={
          <a href="#ann" className="font-medium underline">
            Ann Lee
          </a>
        }
        body={text}
        renderedBody={<LinkedText text={text} />}
        attachment={<MessageLinkPreview heard={heard} preview={story} />}
        feedback={
          <button
            type="button"
            aria-label="Like comment"
            className="h-11 min-w-11 shrink-0 rounded-full border px-2"
          >
            ❤️
          </button>
        }
      />
      <CommentRow
        author={
          <a href="#salem" className="font-medium underline">
            Salem Silva
          </a>
        }
        body={`Read it. The weather section is the real story. ${plain.url}`}
        renderedBody={
          <LinkedText text={`Read it. The weather section is the real story. ${plain.url}`} />
        }
        attachment={<MessageLinkPreview heard={heard} preview={plain} />}
      />
      <div className="flex flex-wrap gap-2">
        <div className="w-full">
          <ComposerLinkPreview heard={heard} draft={draft('ready')} />
        </div>
        <input
          aria-label="Add a comment"
          readOnly
          value={text}
          className="h-11 min-w-0 flex-1 rounded-full border border-gray-300 px-4 text-base dark:border-gray-700 dark:bg-gray-900"
        />
        <button
          type="button"
          className="h-11 rounded-full bg-gray-900 px-4 text-base text-white dark:bg-white dark:text-gray-900"
        >
          Reply
        </button>
      </div>
    </section>
  ),
}
export const Comments: Story = { ...comments, globals: desktop }
export const CommentsDark: Story = { ...comments, globals: { ...desktop, theme: 'dark' } }
export const CommentsPhone: Story = { ...comments, globals: phone }
export const CommentsPhoneDark: Story = { ...comments, globals: { ...phone, theme: 'dark' } }
