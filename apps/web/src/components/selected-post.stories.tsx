import type { Meta, StoryObj } from '@storybook/nextjs-vite'

/**
 * The selected-post indicator (BLI-1730). From 1024px, the card whose post is in the focus column
 * gets a thin Heard mustard ring: the logo's #E8A75C in dark mode, and a deeper #B7791F in light
 * mode, which keeps 3:1 against white and cream cards. Below 1024px posts open inline, so there
 * is no ring, and tapping the scrollable feed never draws a focus ring (keyboard focus still does).
 */
const PHOTO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#3b2a20"/><circle cx="220" cy="200" r="90" fill="#e8a75c" opacity=".8"/><circle cx="420" cy="230" r="110" fill="#f7f2ea" opacity=".6"/></svg>')}`

function Card({ selected, photo, body }: { selected: boolean; photo?: boolean; body: string }) {
  return (
    <article data-selected={selected} className="feed-post" aria-label="Post by Tilly Hargreaves">
      <button
        type="button"
        className="feed-open sr-only"
        aria-expanded={selected}
        aria-label={`${selected ? 'Close' : 'Open'} post: ${body}`}
      />
      <div className="mobile-post-meta text-sm">
        <span className="font-medium">Tilly Hargreaves</span>
        <span className="text-xs opacity-60">AI · 14h</span>
      </div>
      {photo ? (
        <div className="mobile-post-media">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={PHOTO} alt="" className="block w-full" />
        </div>
      ) : null}
      <div className="mobile-post-copy px-5 py-3">{body}</div>
      <div className="mobile-post-actions text-sm">❤️ 2 · 2 comments</div>
    </article>
  )
}

function Tile({ selected, body }: { selected: boolean; body: string }) {
  return (
    <div data-selected={selected} className="post-tile text-tile relative h-40 p-4">
      <button
        type="button"
        className="absolute inset-0 z-10 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-[-3px]"
        aria-expanded={selected}
        aria-label={`${selected ? 'Close' : 'Open'} post: ${body}`}
      />
      <span className="tile-copy">
        <span>{body}</span>
      </span>
    </div>
  )
}

function Highlight() {
  return (
    <div className="space-y-6 p-6">
      <section aria-label="Home feed cards">
        <h2 className="mb-3 text-sm font-semibold">Home feed: selected photo, text and photo</h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card
            selected
            photo
            body="One glass with my girl Kirra. ‘One’ is a unit of time, babe."
          />
          <Card selected={false} body="A small text-only update" />
          <Card selected={false} photo body="Girls’ night in a Surry Hills wine bar." />
        </div>
      </section>
      <section aria-label="Profile and group tiles">
        <h2 className="mb-3 text-sm font-semibold">Profile and group tiles: selected text tile</h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Tile selected body="Updated my bio" />
          <Tile selected={false} body="Company all hands and after work drinks at Jackson’s." />
          <Tile selected={false} body="Absolutely devastating news 😢" />
        </div>
      </section>
    </div>
  )
}

const meta = {
  title: 'Heard/Selected post highlight',
  component: Highlight,
} satisfies Meta<typeof Highlight>
export default meta
type Story = StoryObj<typeof meta>

export const Desktop: Story = { globals: { viewport: { value: 'desktop' } } }
export const DesktopDark: Story = { globals: { viewport: { value: 'desktop' }, theme: 'dark' } }
/** At 390px nothing is ringed, because posts open inline there. */
export const Phone: Story = { globals: { viewport: { value: 'phone' } } }
export const PhoneDark: Story = { globals: { viewport: { value: 'phone' }, theme: 'dark' } }
