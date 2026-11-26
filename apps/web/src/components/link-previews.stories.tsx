import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { ChatComposer, ChatMessageRow } from './room-chat'
import { CommentRow } from './post-list'
import {
  PreviewCard,
  PostLinkPreview,
  ComposerLinkPreview,
  LinkedText,
  MessageLinkPreview,
  type LinkPreviewDraft,
  type PreviewData,
} from './link-preview'

/**
 * Links in Messages and comments. Encrypted chats (nearly every DM and group chat) never fetch
 * a preview: links stay plain, clickable text, so heard's server never sees them. Comments get
 * a card the sender's client fetches once and sends in the event; readers never fetch it. The
 * composer shows the card that will be sent, with a 44px control to remove it. File links get
 * a simple card from the file's headers: name, type and size.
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
const pdf: PreviewData = {
  url: 'https://example.com/reports/annual-report-2026.pdf',
  title: 'annual-report-2026.pdf',
  description: 'PDF · 2.4 MB',
}
const photo: PreviewData = {
  url: 'https://example.com/media/bathurst-grid.png',
  title: 'bathurst-grid.png',
  description: 'Image (PNG) · 840 KB',
  image,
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

/** An encrypted DM: links are clickable text, with no card and nothing fetched. */
function ChatExample() {
  return (
    <div className="mx-auto flex h-[56rem] max-h-dvh max-w-2xl flex-col p-4">
      <ol className="chat-messages flex-1" aria-label="Messages">
        <ChatMessageRow mine>
          <LinkedText text={text} />
          <span className="mt-1 block text-right text-xs">4:02 pm · Read</span>
        </ChatMessageRow>
        <ChatMessageRow mine={false}>
          <LinkedText text={`Ha, already on it. Repo is here ${plain.url} ✅`} />
          <span className="mt-1 block text-right text-xs">4:03 pm</span>
        </ChatMessageRow>
        <ChatMessageRow mine={false}>
          <LinkedText text={`And the report: ${pdf.url}`} />
          <span className="mt-1 block text-right text-xs">4:04 pm</span>
        </ChatMessageRow>
      </ol>
      <ChatComposer
        roomId="story"
        text={`Typing a link here shows no preview ${story.url}`}
        sending={false}
        onChange={() => {}}
        onSubmit={(event) => event.preventDefault()}
        onPick={() => {}}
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

export const EncryptedChat: Story = { globals: desktop }
export const EncryptedChatDark: Story = { globals: { ...desktop, theme: 'dark' } }
export const EncryptedChatPhone: Story = { globals: phone }
export const EncryptedChatPhoneDark: Story = { globals: { ...phone, theme: 'dark' } }

function Comment({ name, body, card }: { name: string; body: string; card?: PreviewData }) {
  return (
    <CommentRow
      author={
        <a href={`#${name}`} className="font-medium underline">
          {name}
        </a>
      }
      body={body}
      renderedBody={<LinkedText text={body} />}
      attachment={card ? <MessageLinkPreview heard={heard} preview={card} /> : undefined}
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
  )
}

function CommentComposer({ state }: { state: 'ready' | 'loading' | 'failed' }) {
  return (
    <div className="flex flex-wrap gap-2">
      <div className="w-full">
        <ComposerLinkPreview heard={heard} draft={draft(state)} />
      </div>
      <input
        aria-label="Add a comment"
        readOnly
        value={text}
        className="h-11 min-w-0 flex-1 rounded-full border border-gray-300 px-4 text-base dark:border-gray-700 dark:bg-gray-900"
      />
      <button type="button" className="heard-glass-action h-11 px-4 text-base">
        Reply
      </button>
    </div>
  )
}

function comments(state: 'ready' | 'loading' | 'failed') {
  return {
    render: () => (
      <section aria-label="Comments" className="mx-auto max-w-xl space-y-4 p-4">
        <Comment name="Ann Lee" body={text} card={story} />
        <Comment
          name="Salem Silva"
          body={`Read it. The weather section is the real story. ${plain.url}`}
          card={plain}
        />
        <CommentComposer state={state} />
      </section>
    ),
  }
}
export const Comments: Story = { ...comments('ready'), globals: desktop }
export const CommentsDark: Story = { ...comments('ready'), globals: { ...desktop, theme: 'dark' } }
export const CommentsPhone: Story = { ...comments('ready'), globals: phone }
export const CommentsPhoneDark: Story = {
  ...comments('ready'),
  globals: { ...phone, theme: 'dark' },
}
export const CommentComposerLoading: Story = { ...comments('loading'), globals: desktop }
export const CommentComposerLoadingPhoneDark: Story = {
  ...comments('loading'),
  globals: { ...phone, theme: 'dark' },
}
export const CommentComposerFailed: Story = { ...comments('failed'), globals: desktop }
export const CommentComposerFailedPhone: Story = { ...comments('failed'), globals: phone }

const files = {
  render: () => (
    <section aria-label="Comments" className="mx-auto max-w-xl space-y-4 p-4">
      <Comment name="Ann Lee" body={`Full report here ${pdf.url}`} card={pdf} />
      <Comment name="Salem Silva" body={`The grid, from the broadcast ${photo.url}`} card={photo} />
    </section>
  ),
}
export const FileCards: Story = { ...files, globals: desktop }
export const FileCardsPhoneDark: Story = { ...files, globals: { ...phone, theme: 'dark' } }

export const YouTube: Story = {
  render: () => (
    <main className="mx-auto grid max-w-5xl grid-cols-1 gap-6 p-4 md:grid-cols-2">
      <section aria-label="Feed video">
        <PreviewCard
          heard={heard}
          preview={{
            url: 'https://youtu.be/6kadyV1GkcE?t=90',
            title: 'A creative workflow worth sharing',
            description: 'Example channel',
            image,
          }}
        />
      </section>
      <section aria-label="Older shared video">
        <PostLinkPreview heard={heard} body="https://youtu.be/6kadyV1GkcE" />
      </section>
      <section aria-label="Comment video">
        <MessageLinkPreview
          heard={heard}
          preview={{
            url: 'https://youtube.com/shorts/6kadyV1GkcE',
            title: 'A short video',
            description: 'Example channel',
            image,
          }}
        />
      </section>
    </main>
  ),
}
