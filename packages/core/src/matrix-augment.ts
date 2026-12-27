/** Type registrations for heard's custom Matrix account-data and event types. */
import 'matrix-js-sdk'

declare module 'matrix-js-sdk' {
  interface AccountDataEvents {
    'au.heard.agent_identity_links': {
      version: 1
      links: { directUserId: string; socialUserId: string }[]
    }
    [key: `au.heard.contact_name.${string}`]: { name?: string }
    [key: `au.heard.reposts.${string}`]: { show?: boolean }
    'au.heard.ai_notice': { dismissed_ts?: number }
    'au.heard.sensitive_media': { covered?: boolean }
    'au.heard.post_visibility': { contentWarnings?: boolean }
    'au.heard.connection_requests': {
      users?: string[]
      accepted?: string[]
      previousLeaves?: Record<string, string>
    }
    'au.heard.disconnected_users': { users?: string[] }
    'au.heard.profile_room': { room_id?: string }
    'au.heard.notifications': { seen_ts?: number }
    'au.heard.public_profile_room': { room_id?: string }
  }
}
