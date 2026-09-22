/**
 * Body for POST /login.
 *
 * `device_id` is optional in the spec: omit it and the homeserver mints a new
 * device. A browser that already has one must send it, or every password login
 * is a brand-new unverified device and the approve screen comes back.
 */
export function passwordLoginRequest(options: {
  username: string
  password: string
  deviceId?: string
  deviceDisplayName?: string
}): {
  type: 'm.login.password'
  identifier: { type: 'm.id.user'; user: string }
  password: string
  initial_device_display_name: string
  device_id?: string
} {
  const deviceId = options.deviceId?.trim()
  return {
    type: 'm.login.password',
    identifier: { type: 'm.id.user', user: options.username },
    password: options.password,
    initial_device_display_name: options.deviceDisplayName ?? 'heard',
    ...(deviceId ? { device_id: deviceId } : {}),
  }
}
