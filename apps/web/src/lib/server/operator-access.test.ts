import { expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET as overview, POST as update } from '@/app/api/operator/route'
import { GET as invites, POST as reviewInvite } from '@/app/api/operator/invite-requests/route'
import {
  GET as applications,
  POST as reviewApplication,
} from '@/app/api/operator/persona-applications/route'
import { POST as issuePersonaCode } from '@/app/api/operator/personas/route'
import { GET as reports, POST as submitReport } from '@/app/api/reports/route'

import { GET as workspace, POST as updateWorkspace } from '@/app/api/operator/[workspace]/route'

const session = vi.hoisted(() => vi.fn())
vi.mock('./matrix-auth', () => ({ whoIs: session }))
vi.mock('./env', () => ({
  serverEnv: () => ({
    OPERATOR_ACCESS_MODE: 'server-only',
    OPERATOR_USER_IDS: '@operator:localhost',
  }),
}))

it('closes every browser operator API before checking a Matrix session in server-only mode', async () => {
  session.mockResolvedValue('@operator:localhost')
  for (const route of [
    overview,
    update,
    invites,
    reviewInvite,
    applications,
    reviewApplication,
    issuePersonaCode,
    reports,
  ]) {
    expect((await route(new NextRequest('https://example.org'))).status).toBe(404)
  }
  for (const section of ['alerts', 'staff', 'moderation']) {
    for (const [verb, method] of [
      ['GET', workspace],
      ['POST', updateWorkspace],
    ] as const) {
      const req = new NextRequest('https://example.org/api/operator/' + section, { method: verb })
      expect((await method(req, { params: Promise.resolve({ workspace: section }) })).status).toBe(
        404,
      )
    }
  }
  expect(session).not.toHaveBeenCalled()
})

it('still authenticates members who submit reports', async () => {
  session.mockResolvedValue(null)
  expect(
    (await submitReport(new NextRequest('https://example.org', { method: 'POST' }))).status,
  ).toBe(401)
  expect(session).toHaveBeenCalled()
})
