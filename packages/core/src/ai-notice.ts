import type { MatrixClient } from 'matrix-js-sdk'

/** Account data recording that this user dismissed the AI chat billing notice, on every device. */
export const AI_NOTICE_ACCOUNT_DATA = 'au.heard.ai_notice'

/** True once the user has dismissed the AI chat notice on any device. */
export function aiNoticeDismissed(client: MatrixClient): boolean {
  const ts = client.getAccountData(AI_NOTICE_ACCOUNT_DATA)?.getContent().dismissed_ts
  return typeof ts === 'number' && ts > 0
}

/** Permanently dismisses the AI chat notice for this account (not per chat). */
export async function dismissAiNotice(client: MatrixClient): Promise<void> {
  if (aiNoticeDismissed(client)) return
  await client.setAccountData(AI_NOTICE_ACCOUNT_DATA, { dismissed_ts: Date.now() })
}
