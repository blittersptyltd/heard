import { expect, it, vi } from 'vitest'
import { operatorInfrastructure } from './operator-infrastructure'

it('reports runtime placement alongside explicitly configured external services', () => {
  const db = { service: 'Database', provider: 'Supabase', location: 'Sydney' }
  expect(
    operatorInfrastructure({
      VERCEL: '1',
      VERCEL_REGION: 'syd1',
      HEARD_INFRASTRUCTURE: JSON.stringify([{ ...db, unrelated: 'omitted' }]),
    }),
  ).toEqual([
    { service: 'Web app and API', provider: 'Vercel', location: 'Sydney, Australia (syd1)' },
    db,
  ])
  expect(operatorInfrastructure({ VERCEL: '1', VERCEL_REGION: 'iad1' })[0]?.location).toBe('iad1')
})

it('keeps unconfigured self-hosted instances empty and tolerates invalid labels', () => {
  expect(operatorInfrastructure({})).toEqual([])
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    expect(operatorInfrastructure({ HEARD_INFRASTRUCTURE: '{' })).toEqual([])
    expect(warn).toHaveBeenCalledWith('Invalid HEARD_INFRASTRUCTURE configuration')
  } finally {
    warn.mockRestore()
  }
})
