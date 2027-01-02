import { expect, it, vi } from 'vitest'
import type { HeardClient, HeardPost } from '@heard/core'
import { forPublication, withPublicationMetadata } from './publication-metadata'

it('keeps publication metadata scoped to the sending composer and follows encrypted files on edit', () => {
  const sendEvent = vi.fn()
  const client = { sendEvent } as unknown as HeardClient['matrix']
  const images = [{ file: { url: 'mxc://host/a' } }, { file: { url: 'mxc://host/b' } }]
  const old = { disclosure: { aiMedia: [0], assistant: true }, images } as unknown as HeardPost
  const editor = forPublication(client, { declared: true }, old)
  const edit = { 'm.new_content': { images: [...images].reverse() } }
  editor.sendEvent('room', 'au.heard.post' as never, edit as never)
  const body = sendEvent.mock.calls[0][2]
  expect(body.disclosure).toEqual({ aiMedia: [1], assistant: true, declared: true })
  expect(body['m.new_content'].disclosure).toEqual(body.disclosure)
  expect(edit).not.toHaveProperty('disclosure')
  expect(forPublication(client)).toBe(client)
})

it('retains a known label on readback even when an edit omits it', () => {
  const event = {
    getSender: () => 'author',
    getOriginalContent: () => ({ disclosure: { aiText: true } }),
  }
  const heard = {
    matrix: { getRoom: () => ({ findEventById: () => event }) },
  } as unknown as HeardClient
  const post = { roomId: 'room', author: 'author' } as HeardPost
  expect(withPublicationMetadata(heard, post).disclosure).toEqual({ aiText: true })
})
