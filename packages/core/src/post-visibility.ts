import { ClientEvent, type MatrixClient, type MatrixEvent } from 'matrix-js-sdk'

export const POST_VISIBILITY_ACCOUNT_DATA = 'au.heard.post_visibility'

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
    if (event.getType() === POST_VISIBILITY_ACCOUNT_DATA) notify()
  }
  client.on(ClientEvent.AccountData, onChange)
  return () => {
    client.off(ClientEvent.AccountData, onChange)
  }
}
