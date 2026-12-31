import { z } from 'zod'
export interface OwnerService {
  appUrl: string
  agentToken: string
  fetch?: typeof fetch
}
export async function call(
  input: OwnerService,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
) {
  const res = await (input.fetch ?? fetch)(
    `${input.appUrl.replace(/\/+$/, '')}/api/agents/me/${path}`,
    {
      ...(signal ? { signal } : {}),
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${input.agentToken}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
  )
  const result = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    // Codes only, never arbitrary upstream error strings or credentials.
    const codes = [
      'change_unverified',
      'post_unavailable',
      'post_changed',
      'post_unverified',
      'protected_member',
      'not_owner_post',
      'cannot_post',
      'herd_rules',
      'rules_not_accepted',
      'unauthorised',
      'not_agent',
      'revoked',
      'grant_off',
      'not_herd_creator',
      'encrypted_herd',
      'herd_unavailable',
      'invalid_image',
      'upload_failed',
      'herd_image_unverified',
      'herd_image_conflict',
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

export async function getHerdPost(
  service: OwnerService,
  herdId: string,
  eventId: string,
  signal?: AbortSignal,
) {
  const result = await call(service, 'manage-herd', { action: 'read', herdId, eventId }, signal)
  const saved = z
    .object({
      action: z.literal('read'),
      herdId: z.literal(herdId),
      eventId: z.literal(eventId),
      author: z.string().min(1),
      publishedAt: z.number().int(),
      editedAt: z.number().int().optional(),
      format: z.literal('markdown'),
      text: z.string().max(25000),
      images: z
        .array(
          z.object({
            url: z.string().startsWith('mxc://'),
            mimetype: z.string(),
            w: z.number().optional(),
            h: z.number().optional(),
            description: z.string().optional(),
          }),
        )
        .max(6),
      contentWarning: z.string().optional(),
      sensitive: z.boolean(),
    })
    .safeParse(result)
  if (!saved.success) throw Error('heard: post_unverified')
  return saved.data
}
