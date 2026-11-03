/** Type registrations for heard's custom Matrix account-data and event types. */
import 'matrix-js-sdk'

declare module 'matrix-js-sdk' {
  interface AccountDataEvents {
    [key: `au.heard.contact_name.${string}`]: { name?: string }
    'au.heard.ai_notice': { dismissed_ts?: number }
    'au.heard.connection_requests': { users?: string[] }
    'au.heard.disconnected_users': { users?: string[] }
    'au.heard.profile_room': { room_id?: string }
    'au.heard.notifications': { seen_ts?: number }
    'au.heard.public_profile_room': { room_id?: string }
  }
}
