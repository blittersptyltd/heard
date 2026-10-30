import { EventStatus, type MatrixEvent } from 'matrix-js-sdk'
import { describe, expect, it } from 'vitest'
import { sendStateOf } from '../src/index.js'

const event = (status: EventStatus | null) => ({ status }) as unknown as MatrixEvent

describe('sendStateOf', () => {
  it('reports only unconfirmed local sends', () => {
    expect(sendStateOf(event(EventStatus.ENCRYPTING))).toBe('sending')
    expect(sendStateOf(event(EventStatus.QUEUED))).toBe('sending')
    expect(sendStateOf(event(EventStatus.SENDING))).toBe('sending')
    expect(sendStateOf(event(EventStatus.NOT_SENT))).toBe('failed')
    expect(sendStateOf(event(EventStatus.CANCELLED))).toBe('failed')
    expect(sendStateOf(event(EventStatus.SENT))).toBeUndefined()
    expect(sendStateOf(event(null))).toBeUndefined()
  })
})
