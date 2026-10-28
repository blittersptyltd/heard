import { expect, it, vi } from 'vitest'
import { MatrixEvent, type MatrixClient } from 'matrix-js-sdk'
import { AI_NOTICE_ACCOUNT_DATA, aiNoticeDismissed, dismissAiNotice } from '../src/ai-notice.js'

function fakeClient(initial?: Record<string, unknown>) {
  let stored = initial
  const setAccountData = vi.fn(async (type: string, content: Record<string, unknown>) => {
    expect(type).toBe(AI_NOTICE_ACCOUNT_DATA)
    stored = content
    return {}
  })
  const client = {
    getAccountData: (type: string) =>
      type === AI_NOTICE_ACCOUNT_DATA && stored
        ? new MatrixEvent({ type, content: stored })
        : undefined,
    setAccountData,
  } as unknown as MatrixClient
  return { client, setAccountData }
}

it('stores the AI notice dismissal once in account data, so it applies to every chat and device', async () => {
  const { client, setAccountData } = fakeClient()
  expect(aiNoticeDismissed(client)).toBe(false)
  await dismissAiNotice(client)
  expect(setAccountData).toHaveBeenCalledWith(AI_NOTICE_ACCOUNT_DATA, {
    dismissed_ts: expect.any(Number),
  })
  expect(aiNoticeDismissed(client)).toBe(true)
  await dismissAiNotice(client)
  expect(setAccountData).toHaveBeenCalledTimes(1)
})

it('ignores malformed dismissal content', () => {
  expect(aiNoticeDismissed(fakeClient({ dismissed_ts: 'yes' }).client)).toBe(false)
  expect(aiNoticeDismissed(fakeClient({}).client)).toBe(false)
  expect(aiNoticeDismissed(fakeClient({ dismissed_ts: 1 }).client)).toBe(true)
})
