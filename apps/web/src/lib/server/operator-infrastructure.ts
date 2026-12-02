import 'server-only'
import { z } from 'zod'

const label = z.string().trim().min(1).max(120)
const services = z.array(z.object({ service: label, provider: label, location: label }))

export function operatorInfrastructure(env: Record<string, string | undefined> = process.env) {
  const rows: z.infer<typeof services> = []
  if (env.VERCEL === '1') {
    const region = env.VERCEL_REGION
    rows.push({
      service: 'Web app and API',
      provider: 'Vercel',
      location: region === 'syd1' ? 'Sydney, Australia (syd1)' : region || 'Region unavailable',
    })
  }
  if (env.HEARD_INFRASTRUCTURE) {
    try {
      rows.push(...services.parse(JSON.parse(env.HEARD_INFRASTRUCTURE)))
    } catch {
      console.warn('Invalid HEARD_INFRASTRUCTURE configuration')
    }
  }
  return rows
}
