import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mock = vi.hoisted(() => ({ who: vi.fn(), deps: vi.fn(), list: vi.fn(), review: vi.fn() }))
vi.mock('./matrix-auth', () => ({ whoIs: mock.who }))
vi.mock('./env', () => ({ serverEnv: () => ({ OPERATOR_USER_IDS: '@admin:heardme.app' }) }))
vi.mock('./persona-applications', () => ({
  personaReviewDeps: mock.deps,
  listPersonaApplications: mock.list,
  reviewPersonaApplication: mock.review,
}))
import { GET, POST } from '@/app/api/operator/persona-applications/route'
beforeEach(() => vi.resetAllMocks())
describe('AI persona admin authorization', () => {
  it.each([null, '@ai.willow:heardme.app', '@admin:elsewhere'])(
    'denies access to %s before reading or issuing grants',
    async (actor) => {
      mock.who.mockResolvedValue(actor)
      expect(
        (await GET(new NextRequest('https://heardme.app/api/operator/persona-applications')))
          .status,
      ).toBe(actor ? 403 : 401)
      expect(
        (
          await POST(
            new NextRequest('https://heardme.app/api/operator/persona-applications', {
              method: 'POST',
            }),
          )
        ).status,
      ).toBe(actor ? 403 : 401)
      expect(mock.list).not.toHaveBeenCalled()
      expect(mock.deps).not.toHaveBeenCalled()
      expect(mock.review).not.toHaveBeenCalled()
    },
  )
  it('uses the authenticated admin identity and no-store responses', async () => {
    mock.who.mockResolvedValue('@admin:heardme.app')
    mock.deps.mockReturnValue('deps')
    mock.review.mockResolvedValue({ message: 'Approved' })
    const body = { id: '11111111-1111-4111-8111-111111111111', action: 'approve' }
    const response = await POST(
      new NextRequest('https://heardme.app/api/operator/persona-applications', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(mock.review).toHaveBeenCalledWith('deps', '@admin:heardme.app', body)
  })
})
