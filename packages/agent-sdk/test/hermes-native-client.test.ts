import { describe, expect, it, vi } from 'vitest'
import { HermesNativeClient, supportedBotCommands } from '../src/hermes-native-client.js'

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

it('uses canonical command and generation-fenced approval RPCs', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ catalog: { pairs: [['status', 'Session status']] }, approvals: [] })
  const client = new HermesNativeClient(config, rpc)
  await client.controls('bot')
  expect(rpc).toHaveBeenLastCalledWith({ operation: 'controls', session: 'bot' })
  rpc
    .mockResolvedValueOnce({ catalog: { pairs: [['status', 'Session status']] }, approvals: [] })
    .mockResolvedValueOnce({ type: 'exec', output: 'Idle' })
  expect(await client.command('bot', 'status', '')).toEqual({ type: 'exec', output: 'Idle' })
  rpc.mockResolvedValue({ status: 'resolved', prompt_id: 'p1' })
  await client.approve('bot', 'p1', 3, 'once')
  expect(rpc).toHaveBeenLastCalledWith({
    operation: 'approve',
    session: 'bot',
    promptId: 'p1',
    generation: 3,
    choice: 'once',
  })
  rpc.mockResolvedValue({ status: 'resolved', prompt_id: 'wrong' })
  await expect(client.approve('bot', 'p1', 3, 'once')).rejects.toThrow()
})

it('filters the generic catalogue without confusing built-ins, aliases and skills', () => {
  expect(
    supportedBotCommands({
      pairs: [
        ['/status', 'Status'],
        ['status', 'Duplicate'],
        ['s', 'Alias'],
        ['reload-mcp', 'Reload'],
        ['model', 'Model'],
        ['liven-setup', 'Skill'],
        ['plugin', 'Unknown plugin'],
        ['approve', 'Approve'],
        ['bad name', 'Invalid'],
      ],
      canon: { s: 'status' },
      builtins: ['status', 'reload-mcp', 'model', 'approve'],
      skills: ['/liven-setup', '/reload-mcp', '/model', '/approve'],
    }),
  ).toEqual([
    { name: 'status', description: 'Status' },
    { name: 's', description: 'Alias' },
    { name: 'liven-setup', description: 'Skill' },
  ])
})
it('rejects unsupported direct calls before native dispatch even if the generic catalogue lists them', async () => {
  const rpc = vi.fn().mockResolvedValue({
    catalog: { pairs: [['reload-mcp', 'Reload MCP']], skills: ['reload-mcp'] },
    approvals: [],
  })
  const client = new HermesNativeClient(config, rpc)
  expect((await client.controls('bot')).commands).toEqual([])
  await expect(client.command('bot', 'reload-mcp', '')).rejects.toThrow('unsupported_command')
  expect(rpc.mock.calls.every(([request]) => request.operation === 'controls')).toBe(true)
})
it('fails closed if discovery is malformed or missing', async () => {
  const rpc = vi.fn().mockResolvedValue({ commands: [{ name: 'status' }], approvals: [] })
  await expect(new HermesNativeClient(config, rpc).command('bot', 'status', '')).rejects.toThrow()
  expect(rpc).toHaveBeenCalledTimes(1)
})
