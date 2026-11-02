import { describe, expect, it, vi } from 'vitest'
import { HermesNativeClient } from '../src/hermes-native-client.js'

const config = { python: '/test/python', source: '/test/source', home: '/test/home' }
const receipt = { admission_id: 'admission', session: 'bot', status: 'queued', outcome: null }
describe('Hermes native transport', () => {
  it('requires durable admissions and exactly one existing Bot Chat', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ capabilities: ['durable-admission-v1'] })
      .mockResolvedValueOnce({ sessions: [{ id: 'bot', title: 'Bot Chat' }] })
    const client = new HermesNativeClient(config, rpc)
    await client.probe()
    expect(await client.botSession()).toBe('bot')
    rpc.mockResolvedValue({ capabilities: [] })
    await expect(client.probe()).rejects.toThrow()
    rpc.mockResolvedValue({ sessions: [] })
    await expect(client.botSession()).rejects.toThrow()
  })
  it('uses stable submission identity and only receipt reads for polling after restart', async () => {
    const rpc = vi.fn().mockResolvedValue(receipt)
    const run = await new HermesNativeClient(config, rpc).submit('bot', 'Hello', 'stable-key')
    expect(rpc).toHaveBeenCalledWith({
      operation: 'submit',
      session: 'bot',
      text: 'Hello',
      key: 'stable-key',
    })
    rpc.mockResolvedValue({ ...receipt, status: 'terminal', outcome: 'completed', output: 'Hi' })
    expect(await new HermesNativeClient(config, rpc).status(run.run_id)).toEqual({
      ...run,
      status: 'completed',
      output: 'Hi',
    })
    expect(rpc).toHaveBeenLastCalledWith({
      operation: 'status',
      session: 'bot',
      admission: 'admission',
    })
  })
  it('holds unknown execution and rejects mismatched receipts', async () => {
    const rpc = vi.fn().mockResolvedValue({ ...receipt, status: 'unknown' })
    const client = new HermesNativeClient(config, rpc)
    const run = await client.submit('bot', 'Hello', 'key')
    expect(run.status).toBe('running')
    rpc.mockResolvedValue({ ...receipt, admission_id: 'other' })
    await expect(client.status(run.run_id)).rejects.toThrow('different admission')
    rpc.mockResolvedValue({ ...receipt, session: 'other' })
    await expect(client.status(run.run_id)).rejects.toThrow()
  })
})

it('retains allowlisted activity only and rejects arbitrary progress strings', async () => {
  const rpc = vi.fn().mockResolvedValue({
    ...receipt,
    status: 'started',
    progress: 'approval',
    reasoning: 'private',
    tool_args: 'private',
  })
  const client = new HermesNativeClient(config, rpc)
  const run = await client.submit('bot', 'Hello', 'key')
  expect(run.progress).toBe('approval')
  expect(run).not.toHaveProperty('reasoning')
  expect(run).not.toHaveProperty('tool_args')
  rpc.mockResolvedValue({ ...receipt, status: 'started', progress: 'untrusted free text' })
  await expect(client.submit('bot', 'Hello', 'key')).rejects.toThrow()
})

it('stages bytes using the native image API and submits references atomically', async () => {
  const image = { path: '/profile/cache/images/test.png', mime: 'image/png' }
  const rpc = vi.fn().mockResolvedValueOnce(image).mockResolvedValue(receipt)
  const client = new HermesNativeClient(config, rpc)
  const staged = await client.stageImage('bot', new Uint8Array([1, 2, 3]), 'image/png')
  expect(rpc).toHaveBeenCalledWith({
    operation: 'image',
    session: 'bot',
    data: 'data:image/png;base64,AQID',
  })
  await client.submit('bot', 'Describe these pixels', 'stable', [staged])
  expect(rpc).toHaveBeenLastCalledWith({
    operation: 'submit',
    session: 'bot',
    text: 'Describe these pixels',
    key: 'stable',
    images: [image],
  })
})
it('rejects oversized or unsupported native image payloads before RPC', async () => {
  const rpc = vi.fn()
  const client = new HermesNativeClient(config, rpc)
  for (const [bytes, mime] of [
    [new Uint8Array(0), 'image/png'],
    [new Uint8Array(5 * 1024 * 1024 + 1), 'image/png'],
    [new Uint8Array([1]), 'image/avif'],
  ] as const)
    await expect(client.stageImage('bot', bytes, mime)).rejects.toThrow('Use PNG')
  expect(rpc).not.toHaveBeenCalled()
})
