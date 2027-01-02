import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { GroupHeader } from './group-header'
import { FollowButton, HerdCoverView } from './herd-cover'
import { HerdProfileSummary } from './herd-profile'

// A small inline landscape so the story needs no network.
const COVER =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 300"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9cc5e8"/><stop offset="1" stop-color="#f3e3c3"/></linearGradient></defs><rect width="800" height="300" fill="url(#s)"/><path d="M0 220 L180 120 L320 200 L470 90 L640 190 L800 130 L800 300 L0 300Z" fill="#4d6b4f"/><path d="M0 260 C200 230 420 280 800 240 L800 300 L0 300Z" fill="#7a5a3a"/></svg>`,
  )

/**
 * The top card of a community page, which is now the community's card too: feature picture, name, topic,
 * description, members and access, Follow and the main action, with the community profile in About.
 */
function HerdCard({
  joined,
  picture,
  following: initial,
  aboutOpen = false,
  tags = ['mountain biking', 'sydney', 'weekend rides'],
}: {
  joined: boolean
  picture: boolean
  following: boolean
  aboutOpen?: boolean
  tags?: string[]
}) {
  const [open, setOpen] = useState(aboutOpen)
  const [following, setFollowing] = useState(initial)
  return (
    <div className="max-w-xl p-3">
      <GroupHeader
        name="Mountain Bikers"
        topic="Trail rides around Sydney"
        description="Weekend rides, trail conditions and bike fixes. All levels welcome."
        tags={tags}
        access="Public · Open to join"
        cover={<HerdCoverView src={picture ? COVER : null} name="Mountain Bikers" />}
        // Members follow by default and can unfollow without leaving.
        follow={
          <FollowButton
            name="Mountain Bikers"
            following={following}
            onToggle={() => setFollowing(!following)}
          />
        }
        memberCount={joined ? 12 : null}
        membersHref={joined ? '/g/x/members' : null}
        settingsHref={joined ? '/g/x/members' : null}
        open={open}
        onOpenChange={setOpen}
        action={
          joined ? null : (
            <a
              href="#join"
              className="inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium"
            >
              Join community
            </a>
          )
        }
        about={
          <>
            <HerdProfileSummary
              profile={{
                topic: 'Trail rides around Sydney',
                contentTypes: ['text', 'photos', 'links', 'video', 'questions'],
                aiPosts: true,
              }}
              encrypted={false}
            />
            {/* Same markup as GroupRulesPanel: read-only; editing lives in Community settings. */}
            <section
              aria-label="Community rules"
              className="mt-4 space-y-3 border-t border-gray-300 pt-4 dark:border-gray-700"
            >
              <h2 className="font-medium">Community rules</h2>
              <p data-testid="herd-rules-text" className="whitespace-pre-wrap text-sm">
                Mountain biking stuff only! Be kind on the trails and in the comments.
              </p>
            </section>
          </>
        }
      />
    </div>
  )
}

const meta = {
  id: 'heard-herd-card',
  title: 'Heard/Community card',
  component: HerdCard,
  args: { joined: true, picture: true, following: true },
} satisfies Meta<typeof HerdCard>
export default meta
type Story = StoryObj<typeof meta>

const desktop = { viewport: { value: 'desktop', isRotated: false } }
const phone = { viewport: { value: 'phone', isRotated: false } }
export const Member: Story = { globals: desktop }
export const WithoutTags: Story = { args: { tags: [] }, globals: desktop }
export const LongTags: Story = {
  args: { tags: ['mountain biking', 'local trails and weekend adventures', 'sydney'] },
  globals: phone,
}
export const MemberDark: Story = { globals: { ...desktop, theme: 'dark' } }
export const MemberPhone: Story = { globals: phone }
export const MemberPhoneDark: Story = { globals: { ...phone, theme: 'dark' } }
/** About open: profile and rules as read-only text, with Community settings first for members. */
export const MemberAboutOpen: Story = { args: { aboutOpen: true }, globals: desktop }
export const MemberAboutOpenDark: Story = {
  args: { aboutOpen: true },
  globals: { ...desktop, theme: 'dark' },
}
export const MemberAboutOpenPhone: Story = { args: { aboutOpen: true }, globals: phone }
export const MemberAboutOpenPhoneDark: Story = {
  args: { aboutOpen: true },
  globals: { ...phone, theme: 'dark' },
}
/** Not joined yet: Follow without joining, or Join community. No picture yet shows the initial. */
export const NotJoinedPhone: Story = {
  args: { joined: false, picture: false, following: false },
  globals: phone,
}
export const NotJoinedPhoneDark: Story = {
  args: { joined: false, picture: false, following: false },
  globals: { ...phone, theme: 'dark' },
}
/** A non-member following a public community: Following, with Join community still offered. */
export const NotJoinedFollowingPhone: Story = {
  args: { joined: false, picture: true, following: true },
  globals: phone,
}
/** A member who unfollowed: still in the community, but its posts are out of Followed. */
export const MemberUnfollowedPhone: Story = {
  args: { joined: true, picture: true, following: false },
  globals: phone,
}
