import { z } from 'zod'
const KEY = 'heard.liven.return'
/** Only resume the profile picker; never accept arbitrary post-login destinations. */
export function rememberLivenReturn(sourceProfileId?: string) {
  try {
    sessionStorage.setItem(
      KEY,
      JSON.stringify({ at: Date.now(), sourceProfileId: sourceProfileId || undefined }),
    )
  } catch {
    /* Storage may be unavailable. */
  }
}
export function destinationAfterLogin() {
  try {
    const raw = sessionStorage.getItem(KEY)
    sessionStorage.removeItem(KEY)
    const parsed = z
      .object({ at: z.number(), sourceProfileId: z.uuid().optional() })
      .safeParse(raw ? JSON.parse(raw) : null)
    if (parsed.success && Date.now() >= parsed.data.at && Date.now() - parsed.data.at < 30 * 60_000)
      return (
        '/settings/profile/liven/connect' +
        (parsed.data.sourceProfileId
          ? `?sourceProfileId=${encodeURIComponent(parsed.data.sourceProfileId)}`
          : '')
      )
  } catch {
    /* Ordinary sign-in still works without storage. */
  }
  return '/home'
}
