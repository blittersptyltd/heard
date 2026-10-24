import 'server-only'
import { createAdminClient } from './supabase-admin'
import { decryptSecret } from './secrets'
import { AnimationError, type AnimationDeps } from './avatar-animation'

export function animationDeps(): AnimationDeps {
  const db = createAdminClient()
  return {
    async config() {
      const { data, error } = await db
        .from('avatar_animation_settings')
        .select('provider, encrypted_key, enabled, per_user_daily, global_daily')
        .eq('id', true)
        .maybeSingle()
      if (error) throw new Error('animation_config_read_failed')
      return data
    },
    async reserve(id, user) {
      const { error } = await db.rpc('reserve_avatar_animation', { p_id: id, p_user: user })
      if (error?.message === 'rate_limited')
        throw new AnimationError(
          429,
          'The daily animation limit has been reached. Try again tomorrow.',
        )
      if (error?.message === 'disabled') throw new AnimationError(503, 'Animation is disabled.')
      if (error) throw new Error('animation_reservation_failed')
    },
    async job(id, user) {
      const { data, error } = await db
        .from('avatar_animation_jobs')
        .select('id, user_id, request_id, status, created_at, provider, encrypted_key')
        .eq('id', id)
        .eq('user_id', user)
        .maybeSingle()
      if (error) throw new Error('animation_job_read_failed')
      return data
    },
    async update(id, values) {
      const { error } = await db.from('avatar_animation_jobs').update(values).eq('id', id)
      if (error) throw new Error('animation_job_write_failed')
    },
    decrypt: decryptSecret,
    fetch,
  }
}
