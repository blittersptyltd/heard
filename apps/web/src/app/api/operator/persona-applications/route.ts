import { NextResponse, type NextRequest } from 'next/server'
import { authorizeOperator } from '@/lib/server/operator-access'
import { OperatorError } from '@/lib/server/operator'
import {
  personaReviewDeps,
  listPersonaApplications,
  reviewPersonaApplication,
} from '@/lib/server/persona-applications'

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}
function failure(error: unknown) {
  if (error instanceof OperatorError) return reply({ error: error.message }, error.status)
  console.error('persona review failed', { kind: 'service_error' })
  return reply(
    { error: 'Could not complete the request. Refresh to check its status before retrying.' },
    503,
  )
}
export async function GET(req: NextRequest) {
  try {
    await authorizeOperator(req)
    const page = Number(req.nextUrl.searchParams.get('page') ?? 0)
    if (!Number.isSafeInteger(page) || page < 0 || page > 10000)
      throw new OperatorError(400, 'Invalid page.')
    return reply(
      await listPersonaApplications(req.nextUrl.searchParams.get('history') === '1', page),
    )
  } catch (error) {
    return failure(error)
  }
}
export async function POST(req: NextRequest) {
  try {
    const actor = await authorizeOperator(req)
    if (!req.headers.get('content-type')?.includes('application/json'))
      throw new OperatorError(415, 'JSON is required.')
    const raw = await req.text()
    if (raw.length > 1024) throw new OperatorError(413, 'Request is too large.')
    let input: unknown
    try {
      input = JSON.parse(raw)
    } catch {
      throw new OperatorError(400, 'Invalid request.')
    }
    return reply(await reviewPersonaApplication(personaReviewDeps(), actor, input))
  } catch (error) {
    return failure(error)
  }
}
