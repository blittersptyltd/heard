import { expect, it } from 'vitest'
import type { HeardMessage, HermesLive } from '@heard/core'
import { hermesCaption, visibleHermesReply } from './hermes-mirror'

const stream: HermesLive = {
  version: 1,
  session: 'test',
  active: false,
  phase: 'saving',
  expiresAt: 20000,
  text: 'Here you go.\n\nMEDIA:/private/file one.png\n\nThoughts?',
}
const reply: HeardMessage = {
  sender: '@ai.bot:test',
  body: 'Here you go.\n\n\n\nThoughts?',
  ts: 1,
  wasEncrypted: true,
  roomId: '!chat:test',
  eventId: '$reply',
  hermesMirror: true,
  images: [{ info: { mimetype: 'image/png', size: 123 } }],
}
const me = '@owner:test'

it('cleans partial and complete Hermes image directives without removing ordinary paths or links', () => {
  expect(hermesCaption('Preview\nMEDIA:/home/private/incom')).toBe('Preview')
  expect(hermesCaption('Look\n@image:"/tmp/image 1.png"\nMEDIA:/tmp/image2.png')).toBe('Look')
  expect(hermesCaption('![Preview](MEDIA:/tmp/image.png)')).toBe('Preview')
  expect(hermesCaption('MEDIA:/tmp/image.png', 'Image unavailable')).toBe('Image unavailable')
  const ordinary =
    'Use MEDIA: in the prompt.\n/media/example.jpg\nMEDIA:https://example.org/test.png'
  expect(hermesCaption(ordinary)).toBe(ordinary)
})

it('suppresses the provisional caption only after the current image is saved', () => {
  expect(visibleHermesReply(stream, [reply], me)).toBeNull()
  expect(visibleHermesReply(stream, [{ ...reply, images: undefined }], me)?.text).toBe(
    'Here you go.\n\n\n\nThoughts?',
  )
  expect(visibleHermesReply(stream, [{ ...reply, body: 'Different reply' }], me)).toBeTruthy()
  expect(visibleHermesReply(stream, [{ ...reply, hermesMirror: false }], me)).toBeTruthy()
})

it('keeps the saved preview hidden while a follow-up is queued and allows a fresh reply', () => {
  const prompt = { ...reply, sender: me, body: 'Another one', images: undefined }
  const queued = [reply, prompt, { ...prompt, hermesMirror: false }]
  expect(visibleHermesReply(stream, queued, me)).toBeNull()
  const active = { ...stream, active: true, phase: 'replying' as const }
  expect(visibleHermesReply(active, queued, me)?.text).toContain('Here you go.')
  expect(visibleHermesReply({ ...stream, text: 'Different answer' }, queued, me)?.text).toBe(
    'Different answer',
  )
  expect(visibleHermesReply(stream, [...queued, { ...reply, body: 'New turn' }], me)).toBeTruthy()
})

it('handles image-only replies and keeps active typing distinct from a completed reply', () => {
  const imageOnly = { ...stream, text: 'MEDIA:/private/photo.png' }
  expect(visibleHermesReply(imageOnly, [], me)?.text).toBe('')
  expect(visibleHermesReply(imageOnly, [{ ...reply, body: '' }], me)).toBeNull()
  expect(
    visibleHermesReply({ ...stream, active: true, phase: 'replying' }, [reply], me),
  ).toMatchObject({ phase: 'replying', text: '' })
})

it('matches the stream limit without treating an unrelated short prefix as the same reply', () => {
  const text = 'x'.repeat(16000)
  expect(visibleHermesReply({ ...stream, text }, [{ ...reply, body: text + '!' }], me)).toBeNull()
  expect(visibleHermesReply({ ...stream, text: 'Here' }, [reply], me)?.text).toBe('Here')
})

it('keeps the live caption on the current early photo until the transcript replaces it', () => {
  const preview = { ...reply, body: '', hermesPhotoPreviewSession: 'test' }
  const typing = { ...stream, active: true, phase: 'replying' as const, text: 'Here you' }
  const queued = { ...reply, sender: me, body: 'Next prompt', images: undefined }
  expect(visibleHermesReply(typing, [preview], me)).toMatchObject({
    photo: preview,
    text: 'Here you',
  })
  expect(visibleHermesReply(stream, [preview, queued], me)).toMatchObject({
    photo: preview,
    text: hermesCaption(stream.text),
  })
  expect(visibleHermesReply(stream, [reply], me)).toBeNull()
  expect(visibleHermesReply(typing, [preview, queued], me)?.photo).toBeUndefined()
  expect(
    visibleHermesReply(stream, [preview, { ...reply, body: 'Another answer' }], me)?.photo,
  ).toBeUndefined()
  expect(visibleHermesReply({ ...stream, session: 'other' }, [preview], me)?.photo).toBeUndefined()
  expect(visibleHermesReply({ ...stream, phase: 'approval' }, [preview], me)?.photo).toBeUndefined()
  expect(
    visibleHermesReply({ ...stream, text: 'Unrelated text' }, [preview], me)?.photo,
  ).toBeUndefined()
  expect(visibleHermesReply({ ...stream, text: 'MEDIA:/private/x.png' }, [preview], me)).toBeNull()
})
