import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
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

it('creates a separate session with stable request identity and validates the returned id', async () => {
  const rpc = vi.fn().mockResolvedValue({ id: 'new-session' })
  const client = new HermesNativeClient(config, rpc)
  expect(await client.createSession('old-session', 'stable-request')).toBe('new-session')
  expect(rpc).toHaveBeenCalledWith({
    operation: 'fresh',
    session: 'old-session',
    key: 'stable-request',
  })
  rpc.mockResolvedValue({ id: '' })
  await expect(client.createSession('old-session', 'stable-request')).rejects.toThrow()
})

it('uses the installed native create contract without copying messages, images or title', () => {
  const result = execFileSync(
    'python3',
    [
      '-c',
      String.raw`
import ast, asyncio, pathlib, sys
source = pathlib.Path(sys.argv[1]).read_text().split('const BRIDGE = String.raw\x60', 1)[1].split('\x60', 1)[0]
node = next(n for n in ast.walk(ast.parse(source)) if isinstance(n, ast.AsyncFunctionDef) and n.name == 'dispatch')
class Client:
    def __init__(self): self.calls = []
    async def rpc(self, name, **args):
        self.calls.append((name, args))
        if name == 'session.info':
            return {'cwd': '/workspace', 'launch_request': {'source': 'cli', 'model': 'chosen', 'title': 'Bot Chat', 'request_id': 'old', 'messages': ['private'], 'images': ['old.png']}}
        if name == 'runtime.describe':
            return {'capabilities': ['local-cli-create-v1'], 'session_create': {'parameters': ['source', 'model', 'cwd', 'title', 'request_id']}}
        if name == 'session.create': return {'stored_session_id': 'fresh'}
        raise AssertionError(name)
client = Client()
scope = {'client': client}
exec(compile(ast.Module(body=[node], type_ignores=[]), '<native-dispatch>', 'exec'), scope)
result = asyncio.run(scope['dispatch']({'operation': 'fresh', 'session': 'old-session', 'key': 'stable'}))
assert result == {'id': 'fresh'}
assert client.calls[-1] == ('session.create', {'request_id': 'stable', 'source': 'cli', 'model': 'chosen', 'cwd': '/workspace'})
print('ok')
`,
      fileURLToPath(new URL('../src/hermes-native-client.ts', import.meta.url)),
    ],
    { encoding: 'utf8' },
  )
  expect(result.trim()).toBe('ok')
})

it('reads context usage from native stats without breaking controls when stats are unavailable', () => {
  const result = execFileSync(
    'python3',
    [
      '-c',
      String.raw`
import ast, asyncio, pathlib, sys
source = pathlib.Path(sys.argv[1]).read_text().split('const BRIDGE = String.raw\x60', 1)[1].split('\x60', 1)[0]
node = next(n for n in ast.walk(ast.parse(source)) if isinstance(n, ast.AsyncFunctionDef) and n.name == 'dispatch')
class Client:
    async def rpc(self, name, **args):
        if name == 'commands.catalog': return {}
        if name == 'session.resume': return {'prompts': []}
        if name == 'session.info': return {'model': 'chosen'}
        if name == 'runtime.describe': return {'capabilities': ['local-cli-create-v1']}
        if name == 'session.stats':
            assert args == {'session_id': 'bot'}
            if self.value == 'error': raise RuntimeError('unsupported')
            return self.value
        raise AssertionError(name)
client = Client()
async def attach(session): pass
scope = {'client': client, 'attached': set(), 'asyncio': asyncio, 'attach': attach}
exec(compile(ast.Module(body=[node], type_ignores=[]), '<native-dispatch>', 'exec'), scope)
for value, expected in [({'context_tokens':124000,'context_length':256000},{'used':124000,'limit':256000}), ({'context_tokens':0,'context_length':256000},{'used':0,'limit':256000}), ({'context_tokens':0,'context_length':None},None), ({'context_tokens':-1,'context_length':100},None), ({'context_tokens':True,'context_length':100},None), ('error',None)]:
    client.value = value
    result = asyncio.run(scope['dispatch']({'operation':'controls','session':'bot'}))
    assert result['session'].get('context') == expected
    assert result['session']['model'] == 'chosen'
    assert result['session']['canStartFresh'] is True
print('ok')
`,
      fileURLToPath(new URL('../src/hermes-native-client.ts', import.meta.url)),
    ],
    { encoding: 'utf8' },
  )
  expect(result.trim()).toBe('ok')
})

it('preserves context metrics in validated control snapshots', async () => {
  const rpc = vi.fn().mockResolvedValue({
    catalog: { pairs: [] },
    approvals: [],
    session: {
      id: 'bot',
      canStartFresh: true,
      context: { used: 124000, limit: 256000 },
    },
  })
  const client = new HermesNativeClient(config, rpc)
  expect((await client.controls('bot')).session?.context).toEqual({ used: 124000, limit: 256000 })
})
