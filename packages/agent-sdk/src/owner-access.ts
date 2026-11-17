import { toWireImage, type PostAsMeImage } from './post-as-owner.js'
interface OwnerService {
  appUrl: string
  agentToken: string
  fetch?: typeof fetch
}
async function call(input: OwnerService, path: string, body?: unknown) {
  const res = await (input.fetch ?? fetch)(
    `${input.appUrl.replace(/\/+$/, '')}/api/agents/me/${path}`,
    {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${input.agentToken}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
  )
  const result = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    // Codes only, never arbitrary upstream error strings or credentials.
    const codes = [
      'unauthorised',
      'not_agent',
      'revoked',
      'grant_off',
      'publish_unavailable',
      'public_profile_required',
      'encrypted_profile',
      'invalid_input',
      'profile_update_incomplete',
    ]
    const code = codes.includes(String(result.error)) ? String(result.error) : 'service_unavailable'
    const applied = Array.isArray(result.applied)
      ? result.applied.filter((f) => ['name', 'avatar', 'publicBio'].includes(String(f)))
      : []
    throw new Error(
      `heard: ${code}${applied.length ? `; already applied: ${applied.join(', ')}` : ''}`,
    )
  }
  return result
}
export function assistantAccess(input: OwnerService) {
  return call(input, 'access')
}
export async function updateOwnerProfile(
  input: OwnerService & { name?: string; publicBio?: string; avatar?: PostAsMeImage },
) {
  const avatar = input.avatar ? await toWireImage(input.avatar, input.fetch ?? fetch) : undefined
  return call(input, 'profile', {
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.publicBio === undefined ? {} : { publicBio: input.publicBio }),
    ...(avatar ? { avatar: { base64: avatar.base64, mimetype: avatar.mimetype } } : {}),
  })
}
