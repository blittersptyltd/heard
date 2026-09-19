import { describe, expect, it } from 'vitest'
import { APP_NAME } from './app'

describe('app', () => {
  it('is named heard', () => {
    expect(APP_NAME).toBe('heard')
  })
})
