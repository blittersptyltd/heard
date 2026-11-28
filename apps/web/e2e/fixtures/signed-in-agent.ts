import type { Page } from '@playwright/test'

export async function mockSignedInAgent(page: Page) {
  await page.addInitScript(() => {
    const session = {
      userId: '@admin:heard.test',
      deviceId: 'fixture',
      accessToken: 'fixture',
      homeserverUrl: 'http://localhost:6167',
    }
    localStorage.setItem('heard.session', JSON.stringify(session))
    Object.assign(window, {
      __heard: {
        isStarted: true,
        userId: session.userId,
        connectionRequests: () => [],
        recoveryStatus: async () => ({ crossSigningReady: false }),
        matrix: {
          getAccessToken: () => 'fixture',
          getUserId: () => session.userId,
          getRooms: () => [],
          getAccountData: () => null,
          getProfileInfo: async (id: string) =>
            id === '@agent.admin.summer:heard.test' || id === '@ai.summer:heard.test'
              ? { displayname: 'Summer Hamilton', avatar_url: 'mxc://heard.test/summer' }
              : { displayname: 'Admin' },
          mxcUrlToHttp: () => '/icon-192.png',
          on: () => {},
          off: () => {},
        },
      },
    })
  })
  const id = '@agent.admin.summer:heard.test'
  await page.route('**/api/agents/social', (route) =>
    route.fulfill({ json: { userIds: ['@ai.summer:heard.test'] } }),
  )
  await page.route('**/api/agents', (route) =>
    route.fulfill({
      json: {
        agents: [
          {
            userId: id,
            ownerUserId: '@admin:heard.test',
            displayName: 'Summer Hamilton',
            runtimeLabel: 'Office Mac Studio',
            canPostAsOwner: false,
            postAsOwnerUsesSession: false,
            revokedAt: null,
          },
        ],
      },
    }),
  )
  return id
}
