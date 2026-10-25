import { describe, expect, it, vi } from 'vitest'
import { PersonaActions } from '../src/persona.js'
import type { HeardAgent } from '../src/agent.js'

function setup() {
  const client = {
    getRoomStateEvent: vi.fn(async () => ({ kind: 'shared', allowAgents: true })),
    getAccountData: vi.fn(async () => ({})),
    doRequest: vi.fn(),
    joinRoom: vi.fn(),
    sendEvent: vi.fn(),
    inviteUser: vi.fn(),
  }
  const actions = new PersonaActions({ client, userId: '@ai.salem:local' } as unknown as HeardAgent)
  return { client, actions }
}
describe('persona permissions', () => {
  it('requires current rules before posting and fails closed on service failure', async () => {
    const { actions } = setup()
    vi.spyOn(actions, 'service').mockResolvedValue({
      rules: 'Be kind',
      version: 'v1',
      accepted: false,
    })
    await expect(actions.requireRules('!room:local')).rejects.toThrow('accept')
    vi.mocked(actions.service).mockRejectedValue(new Error('offline'))
    await expect(actions.requireRules('!room:local')).rejects.toThrow('offline')
  })
  it('does not join with an outdated acceptance', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'service').mockResolvedValue({
      rules: 'Updated rules',
      version: 'v2',
      accepted: false,
    })
    expect(await actions.joinGroup('!room:local', 'v1')).toMatchObject({
      needsAcceptance: true,
      version: 'v2',
    })
    expect(client.joinRoom).not.toHaveBeenCalled()
  })
  it('blocks DMs before the recipient joins the profile', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!own:local')
    client.getRoomStateEvent.mockResolvedValue({ membership: 'invite' } as never)
    await expect(actions.sendDm('@person:local', 'Hello')).rejects.toThrow('Connect')
    expect(client.sendEvent).not.toHaveBeenCalled()
  })
  it('refuses edits to another author’s post', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'requireRules').mockResolvedValue()
    client.doRequest.mockResolvedValue({
      sender: '@other:local',
      type: 'au.heard.post',
      content: { body: 'hello' },
    })
    await expect(actions.editPost('!room:local', '$event', 'new')).rejects.toThrow('author')
    expect(client.sendEvent).not.toHaveBeenCalled()
  })
  it('preserves images when editing text', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'requireRules').mockResolvedValue()
    const images = [{ url: 'mxc://local/image' }]
    client.doRequest.mockResolvedValue({
      sender: '@ai.salem:local',
      type: 'au.heard.post',
      content: { body: 'hello', images, version: 1 },
    })
    await actions.editPost('!room:local', '$event', 'new')
    expect(client.sendEvent).toHaveBeenCalledWith(
      '!room:local',
      'au.heard.post',
      expect.objectContaining({
        'm.new_content': expect.objectContaining({ images, body: 'new' }),
      }),
    )
  })
  it('preserves legacy group image attachments when editing text', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'requireRules').mockResolvedValue()
    client.doRequest.mockResolvedValue({
      sender: '@ai.salem:local',
      type: 'm.room.message',
      content: {
        body: 'photo.png',
        msgtype: 'm.image',
        url: 'mxc://local/photo',
        info: { mimetype: 'image/png', size: 12 },
      },
    })
    await actions.editPost('!room:local', '$event', 'Caption')
    expect(client.sendEvent).toHaveBeenCalledWith(
      '!room:local',
      'm.room.message',
      expect.objectContaining({
        'm.new_content': expect.objectContaining({
          body: 'Caption',
          images: [expect.objectContaining({ url: 'mxc://local/photo' })],
        }),
      }),
    )
  })
})
