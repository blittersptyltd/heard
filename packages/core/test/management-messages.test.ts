import { describe, expect, it, vi } from 'vitest'
import type { MatrixClient } from 'matrix-js-sdk'
import { decryptAttachment } from 'matrix-encrypt-attachment'
import { MatrixEvent } from 'matrix-js-sdk'
import { toHeardMessage } from '../src/timeline.js'
import {
  prepareManagementMessage,
  prepareSocialPhotos,
  sendSocialPhotos,
  sendManagementMessage,
  managementImages,
} from '../src/management-messages.js'
function setup(encrypted = true, owner = '@owner:test') {
  const room = {
    getEventForTxnId: vi.fn(),
    hasEncryptionStateEvent: () => encrypted,
    currentState: { getStateEvents: () => ({ getContent: () => ({ version: 1, owner }) }) },
  }
  const client = {
    getRoom: () => room,
    getUserId: () => '@owner:test',
    getMediaConfig: vi.fn(async () => ({})),
    uploadContent: vi.fn(async () => ({ content_uri: 'mxc://test/image' })),
    resendEvent: vi.fn(async () => ({ event_id: '$retried' })),
    sendEvent: vi.fn(async () => ({ event_id: '$sent' })),
  }
  return { client, room, matrix: client as unknown as MatrixClient }
}
const input = { blob: new Blob(['synthetic pixels']), mimetype: 'image/png' }
describe('atomic private management messages', () => {
  it('sends image-only messages without inventing a caption or instruction', async () => {
    for (const count of [1, 2]) {
      const { matrix } = setup()
      const content = await prepareManagementMessage(
        matrix,
        '!control:test',
        '  ',
        Array(count).fill(input),
      )
      expect(content.body).toBe(count === 1 ? 'Image' : 'Images')
      expect(content['au.heard.caption']).toBe('')
      const event = new MatrixEvent({ type: 'm.room.message', content })
      vi.spyOn(event, 'isEncrypted').mockReturnValue(true)
      expect(toHeardMessage(event)?.body).toBe('')
      expect(toHeardMessage(event)?.images).toHaveLength(count)
      // Explicit captions and older messages remain visible, even when they match the fallback.
      event.event.content = { ...content, 'au.heard.caption': 'Image' }
      expect(toHeardMessage(event)?.body).toBe('Image')
      delete event.event.content['au.heard.caption']
      expect(toHeardMessage(event)?.body).toBe(content.body)
    }
  })
  it('encrypts every upload and sends one event with caption and stable transaction identity', async () => {
    const { client, matrix } = setup()
    const content = await prepareManagementMessage(matrix, '!control:test', ' Compare these ', [
      input,
      input,
    ])
    expect(client.sendEvent).not.toHaveBeenCalled()
    expect(content.body).toBe('Compare these')
    expect(managementImages(content)).toHaveLength(2)
    const upload = client.uploadContent.mock.calls[0] as unknown as [Blob, { type: string }]
    expect(upload[1].type).toBe('application/octet-stream')
    const decoded = await decryptAttachment(
      await upload[0].arrayBuffer(),
      content.images![0]!.file!,
    )
    expect(new TextDecoder().decode(decoded)).toBe('synthetic pixels')
    await sendManagementMessage(matrix, '!control:test', content, 'stable')
    await sendManagementMessage(matrix, '!control:test', content, 'stable')
    expect(client.sendEvent.mock.calls[0]).toEqual(client.sendEvent.mock.calls[1])
  })
  it('rejects nonprivate rooms, wrong owners, too many and unsupported images before upload', async () => {
    for (const x of [setup(false), setup(true, '@stranger:test')])
      await expect(
        prepareManagementMessage(x.matrix, '!room:test', 'hi', [input]),
      ).rejects.toThrow()
    const x = setup()
    for (const inputs of [Array(5).fill(input), [{ ...input, mimetype: 'video/mp4' }]])
      await expect(prepareManagementMessage(x.matrix, '!room:test', 'hi', inputs)).rejects.toThrow()
    expect(x.client.uploadContent).not.toHaveBeenCalled()
  })
  it('does not publish a partial bundle when an upload fails', async () => {
    const x = setup()
    x.client.uploadContent
      .mockResolvedValueOnce({ content_uri: 'mxc://test/one' })
      .mockRejectedValueOnce(new Error('offline'))
    await expect(
      prepareManagementMessage(x.matrix, '!room:test', 'hi', [input, input]),
    ).rejects.toThrow('offline')
    expect(x.client.sendEvent).not.toHaveBeenCalled()
  })
  it('does not render plaintext or malformed attachment bundles as private images', () => {
    expect(managementImages({ images: [{ url: 'https://example.com/a.png' }] })).toBeUndefined()
    expect(managementImages({ images: [null] })).toBeUndefined()
  })
})

it('retries the existing failed Matrix echo instead of adding a duplicate transaction', async () => {
  const x = setup()
  const content = await prepareManagementMessage(x.matrix, '!control:test', 'Hello', [])
  const pending = { status: 'not_sent' }
  x.room.getEventForTxnId.mockReturnValue(pending)
  await sendManagementMessage(x.matrix, '!control:test', content, 'stable')
  expect(x.client.resendEvent).toHaveBeenCalledWith(pending, x.room)
  expect(x.client.sendEvent).not.toHaveBeenCalled()
})

it('explains encoded size validation before uploading any part of the draft', async () => {
  const x = setup()
  const oversized = { ...input, blob: new Blob([new Uint8Array(5 * 1024 * 1024 + 1)]) }
  await expect(
    prepareManagementMessage(x.matrix, '!control:test', 'Compare', [input, oversized]),
  ).rejects.toThrow('Image 2 could not be prepared within the 5 MB image limit')
  expect(x.client.uploadContent).not.toHaveBeenCalled()
  expect(x.client.sendEvent).not.toHaveBeenCalled()
})

it('sends one encrypted Social Chat photo bundle, validates the partner again on retry and keeps management separate', async () => {
  const { matrix, room, client } = setup()
  const partner = '@ai.summer:test'
  const members = [
    { userId: partner, membership: 'join' },
    { userId: '@owner:test', membership: 'join' },
  ]
  Object.assign(room, { getMembers: () => members })
  Object.assign(room.currentState, {
    getStateEvents: (type: string) =>
      type === 'au.heard.group' ? { getContent: () => ({ kind: 'dm' }) } : null,
  })
  await expect(prepareManagementMessage(matrix, '!dm', 'caption', [input])).rejects.toThrow()
  await expect(
    prepareSocialPhotos(matrix, '!dm', '@ai.other:test', 'caption', [input]),
  ).rejects.toThrow()
  expect(client.uploadContent).not.toHaveBeenCalled()
  const content = await prepareSocialPhotos(matrix, '!dm', partner, ' A caption ', [input, input])
  expect(content.body).toBe('A caption')
  expect(content['au.heard.caption']).toBe('A caption')
  expect(managementImages(content)).toHaveLength(2)
  expect(client.sendEvent).not.toHaveBeenCalled()
  await sendSocialPhotos(matrix, '!dm', partner, content, 'tx')
  expect(client.sendEvent).toHaveBeenCalledWith('!dm', 'm.room.message', content, 'tx')
  members.push({ userId: '@another:test', membership: 'invite' })
  await expect(sendSocialPhotos(matrix, '!dm', partner, content, 'tx')).rejects.toThrow()
  expect(client.sendEvent).toHaveBeenCalledOnce()
})
