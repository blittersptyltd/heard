/**
 * Messenger routing and panel rules shared by the Messages layout, its pages and tests.
 * Breakpoints: phone < 768px (one screen at a time), tablet 768–1199px (list + chat, profile
 * as a drawer), desktop >= 1200px (list + chat + profile column).
 */
export const TABLET_QUERY = '(min-width: 768px)'
export const DESKTOP_QUERY = '(min-width: 1200px)'
export const WIDE_QUERY = '(min-width: 1440px)'
export const PANEL_PREFERENCE_KEY = 'heard.messages.profilePanel'

export type PanelPreference = 'open' | 'closed'

export function messagesHref(roomId: string, panel = false): string {
  return `/messages/${encodeURIComponent(roomId)}${panel ? '?panel=profile' : ''}`
}

/** Old /dm/ links (push notifications, Activity, bookmarks) keep their query, e.g. ?event=. */
export function legacyDmRedirect(
  roomId: string,
  search: Record<string, string | string[] | undefined>,
): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(search)) {
    if (Array.isArray(value)) value.forEach((v) => query.append(key, v))
    else if (value !== undefined) query.set(key, value)
  }
  const qs = query.toString()
  return `${messagesHref(roomId)}${qs ? `?${qs}` : ''}`
}

export function parsePanelPreference(value: string | null | undefined): PanelPreference | null {
  return value === 'open' || value === 'closed' ? value : null
}

/**
 * Whether the profile panel shows. Phones follow the URL (?panel=profile) so system back
 * closes it; tablets use a drawer that starts closed; desktop remembers the person's choice,
 * defaulting to open at 1440px and wider and closed at 1200–1439px.
 */
export function profilePanelOpen({
  tablet,
  desktop,
  wide,
  urlPanel,
  preference,
  drawerOpen,
}: {
  tablet: boolean
  desktop: boolean
  wide: boolean
  urlPanel: boolean
  preference: PanelPreference | null
  drawerOpen: boolean
}): boolean {
  if (!tablet) return urlPanel
  if (!desktop) return drawerOpen
  if (preference) return preference === 'open'
  return urlPanel || wide
}
