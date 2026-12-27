import { ClientEvent, type MatrixClient, type MatrixEvent } from 'matrix-js-sdk'

export const POST_VISIBILITY_ACCOUNT_DATA = 'au.heard.post_visibility'

// Keep writes independent across devices and older clients that only know about warnings.
export const SENSITIVE_MEDIA_ACCOUNT_DATA = 'au.heard.sensitive_media'

export function sensitiveMediaCovered(client: MatrixClient): boolean {
  return client.getAccountData(SENSITIVE_MEDIA_ACCOUNT_DATA)?.getContent()?.covered !== false
}

export async function setSensitiveMediaCovered(
  client: MatrixClient,
  covered: boolean,
): Promise<void> {
  await client.setAccountData(SENSITIVE_MEDIA_ACCOUNT_DATA, { covered })
}

/** Only an explicit account opt-out should uncover a post. */
export function contentWarningsEnabled(client: MatrixClient): boolean {
  return (
    client.getAccountData(POST_VISIBILITY_ACCOUNT_DATA)?.getContent()?.contentWarnings !== false
  )
}

export async function setContentWarningsEnabled(
  client: MatrixClient,
  enabled: boolean,
): Promise<void> {
  await client.setAccountData(POST_VISIBILITY_ACCOUNT_DATA, { contentWarnings: enabled })
}

export function watchPostVisibility(client: MatrixClient, notify: () => void): () => void {
  const onChange = (event: MatrixEvent) => {
    const type = event.getType()
    if (type === POST_VISIBILITY_ACCOUNT_DATA || type === SENSITIVE_MEDIA_ACCOUNT_DATA) notify()
  }
  client.on(ClientEvent.AccountData, onChange)
  return () => {
    client.off(ClientEvent.AccountData, onChange)
  }
}

// One private account-data event per local Matrix ID or remote subscription ID.
// Independent writes on different devices cannot overwrite another follow's setting.
function repostKey(source: string) {
  const key = Array.from(new TextEncoder().encode(source), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  return `au.heard.reposts.${key}` as const
}

export function repostsEnabled(client: MatrixClient, source: string) {
  return client.getAccountData(repostKey(source))?.getContent()?.show !== false
}

export async function setRepostsEnabled(client: MatrixClient, source: string, show: boolean) {
  await client.setAccountData(repostKey(source), { show })
}
