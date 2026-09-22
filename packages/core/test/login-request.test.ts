import { describe, expect, it } from 'vitest'
import { passwordLoginRequest } from '../src/login-request.js'

describe('passwordLoginRequest', () => {
  it('omits device_id when this browser has no device yet', () => {
    const body = passwordLoginRequest({
      username: 'ada',
      password: 'secret',
      deviceDisplayName: 'heard web',
    })
    expect(body).toEqual({
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user: 'ada' },
      password: 'secret',
      initial_device_display_name: 'heard web',
    })
    expect(body).not.toHaveProperty('device_id')
  })

  it('sends device_id so a returning browser reuses its Matrix device', () => {
    const body = passwordLoginRequest({
      username: 'ada',
      password: 'secret',
      deviceId: 'DEVICE1',
      deviceDisplayName: 'heard web',
    })
    expect(body.device_id).toBe('DEVICE1')
  })

  it('ignores a blank device id so the server mints a device instead of rejecting it', () => {
    const body = passwordLoginRequest({ username: 'ada', password: 'secret', deviceId: '   ' })
    expect(body).not.toHaveProperty('device_id')
    expect(body.initial_device_display_name).toBe('heard')
  })
})
