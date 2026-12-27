import 'server-only'
import { z } from 'zod'
import { origin } from './protocol'
import { InvalidActivity, remoteUrl, signedHeaders, signatureEnvelope } from './transport'
import { signingKey, type Pilot } from './store'
import { requestPilotCheck } from '../public-profile'

export const pilotName = 'braddown'
const result = z.object({
  id: z.uuid(),
  visible: z.boolean(),
  verifyMs: z.number(),
  matrixMs: z.number(),
})
// Delegate reads only. The regular inbox remains the only writer. An explicit
// denial is final, while a missing worker falls back to the full local checks.
export async function checkPilot(
  req: Request,
  bytes: Buffer,
  p: Pilot,
  actorId: string,
  event: string | null,
) {
  if (
    process.env.HEARD_FEDERATION_PILOT !== pilotName ||
    p.username !== pilotName ||
    p.kind !== 'Person' ||
    !p.enabled ||
    !p.signing_key ||
    origin !== 'https://heardme.app' ||
    req.headers.get('host') !== 'heardme.app' ||
    new URL(req.url).pathname !== '/ap/braddown/inbox' ||
    new URL(req.url).search
  )
    return
  const { names } = signatureEnvelope(req, bytes, actorId, origin + '/ap/' + pilotName)
  const id = crypto.randomUUID()
  const start = performance.now()
  const url = remoteUrl(actorId)
  // Never delegate a private signing key, client cookies or client authorization.
  const lookup = signedHeaders(
    url,
    await signingKey(p),
    undefined,
    origin + '/ap/' + pilotName + '#main-key',
  )
  const headers = new Headers()
  for (const name of [
    'host',
    'date',
    'digest',
    'content-type',
    'signature',
    'accept',
    'user-agent',
  ]) {
    const value = req.headers.get(name)
    if (value) headers.set(name, value)
  }
  if (names.some((name) => name !== '(request-target)' && !headers.has(name))) return
  let response
  try {
    response = await requestPilotCheck(
      JSON.stringify({
        id,
        actorId,
        event,
        room: p.room_id,
        headers: Object.fromEntries(headers),
        lookup: Object.fromEntries(lookup),
        body: bytes.toString('base64'),
      }),
      // The persistent worker owns the ordinary service session. Avoid a
      // second login in a cold web process just to pass that session back.
      false,
    )
    if (response?.status === 400) throw new InvalidActivity('Invalid signed delivery')
    if (!response?.ok) {
      await response?.body?.cancel()
      throw Error('pilot unavailable')
    }
    const checked = result.parse(await response.json())
    if (checked.id !== id) throw Error('unexpected receipt')
    console.info('Federation pilot check', {
      verifyMs: checked.verifyMs,
      matrixMs: checked.matrixMs,
      totalMs: Math.round(performance.now() - start),
    })
    return checked.visible
  } catch (error) {
    if (error instanceof InvalidActivity) throw error
    console.warn('Federation pilot local retry', response?.status ?? 0)
    return
  }
}
