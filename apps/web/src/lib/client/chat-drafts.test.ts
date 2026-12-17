import { beforeEach, describe, expect, it } from 'vitest'
import { chatDraft, clearChatDrafts } from './chat-drafts'

beforeEach(clearChatDrafts)
describe('conversation drafts', () => {
  it('keeps the snapshot stable for redundant draft notifications', () => {
    const draft = chatDraft({}, 'me', 'device', 'room')
    const initial = draft.getSnapshot()
    let updates = 0
    const unsubscribe = draft.subscribe(() => updates++)
    draft.setText((value) => value)
    draft.setError(null)
    draft.setSending(false)
    expect(draft.getSnapshot()).toBe(initial)
    expect(updates).toBe(0)
    draft.setText('new draft')
    expect(updates).toBe(1)
    unsubscribe()
  })
  it('keeps files and words in their own room and session', () => {
    const client = {}
    const first = chatDraft(client, '@me:test', 'device', '!first')
    const image = new File(['image'], 'photo.png', { type: 'image/png' })
    first.setText('Work in progress')
    first.setStaged([image])
    const other = chatDraft(client, '@me:test', 'device', '!other')
    expect(other.getSnapshot().text).toBe('')
    expect(other.getSnapshot().staged).toEqual([])
    expect(chatDraft(client, '@me:test', 'device', '!first').getSnapshot().staged[0]).toBe(image)
    for (const draft of [
      chatDraft({}, '@me:test', 'device', '!first'),
      chatDraft(client, '@other:test', 'device', '!first'),
      chatDraft(client, '@me:test', 'new-device', '!first'),
    ])
      expect(draft.getSnapshot().text).toBe('')
  })
  it('retains the retry transaction and lock across unmount, and observes background completion', () => {
    const client = {}
    const draft = chatDraft(client, 'me', 'device', 'room')
    draft.setText('Sending this image')
    draft.sendLock.current = true
    draft.setSending(true)
    draft.setPrepared({ content: {} as never, transactionId: 'same-transaction' })
    const returned = chatDraft(client, 'me', 'device', 'room')
    expect(returned.sendLock.current).toBe(true)
    expect(returned.getSnapshot().prepared?.transactionId).toBe('same-transaction')
    let updates = 0
    const unsubscribe = returned.subscribe(() => updates++)
    draft.setError('Try again')
    draft.setSending(false)
    draft.sendLock.current = false
    expect(returned.getSnapshot()).toMatchObject({
      text: 'Sending this image',
      error: 'Try again',
      sending: false,
    })
    expect(updates).toBe(2)
    draft.setText('')
    draft.setStaged([])
    draft.setPrepared(null)
    expect(returned.getSnapshot().text).toBe('')
    unsubscribe()
  })
  it('releases all saved drafts on sign out, including for a reused client', () => {
    const client = {}
    const old = chatDraft(client, 'me', 'device', 'room')
    old.setText('Private')
    clearChatDrafts()
    old.setText('Late send failure')
    expect(chatDraft(client, 'me', 'device', 'room').getSnapshot().text).toBe('')
  })
})
