import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { HermesNativeClient, supportedBotCommands } from '../src/hermes-native-client.js'

const config = { python: '/test/python', source: '/test/source', home: '/test/home' }
const receipt = { admission_id: 'admission', session: 'bot', status: 'queued', outcome: null }
it('serializes overlapping native reads and continues after a rejected request', async () => {
  let release!: () => void
  const first = new Promise<void>((resolve) => {
    release = resolve
  })
  const rpc = vi
    .fn()
    .mockImplementationOnce(async () => {
      await first
      throw new Error('temporary failure')
    })
    .mockResolvedValueOnce({ sessions: [{ id: 'bot', title: 'Bot Chat' }] })
  const client = new HermesNativeClient(config, rpc)
  const one = client.botSession()
  const rejected = expect(one).rejects.toThrow('temporary failure')
  const two = client.botSession()
  await Promise.resolve()
  expect(rpc).toHaveBeenCalledTimes(1)
  release()
  await rejected
  await expect(two).resolves.toBe('bot')
  expect(rpc).toHaveBeenCalledTimes(2)
})
it('creates only isolated social sessions and rejects tools, private memory or another profile', () => {
  const result = execFileSync(
    'python3',
    [
      '-c',
      String.raw`
import ast, asyncio, pathlib, sys, copy
source = pathlib.Path(sys.argv[1]).read_text().split('const BRIDGE = String.raw\x60', 1)[1].split('\x60', 1)[0]
node = next(n for n in ast.walk(ast.parse(source)) if isinstance(n, ast.AsyncFunctionDef) and n.name == 'dispatch')
class Client:
    def __init__(self): self.calls=[]; self.patch={}
    async def rpc(self, method, **args):
        self.calls.append((method,args))
        if method == 'runtime.describe':
            return {'capabilities':['local-cli-create-v1'], 'session_create':{'parameters':['toolsets','ignore_rules','accept_hooks','max_turns','follow_profile_config']}}
        if method == 'session.create':
            assert args == dict(profile='summer',request_id='key',source='tool',toolsets=[],ignore_rules=True,accept_hooks=False,max_turns=1,follow_profile_config=True)
            return {'stored_session_id':'social'}
        assert method == 'session.info'
        return dict(profile_name='summer',enabled_toolsets=[],tool_count=0,launch_request=dict(source='tool',toolsets=[],ignore_rules=True,accept_hooks=False,max_turns=1)) | self.patch
client=Client(); env={'client':client}
exec(compile(ast.Module(body=[node],type_ignores=[]),'bridge','exec'),env)
async def check():
    call=env['dispatch']
    assert await call(dict(operation='social-session',profile='summer',key='key')) == dict(id='social',isolated=True)
    for patch in [dict(tool_count=1),dict(enabled_toolsets=['terminal']),dict(profile_name='other'),dict(launch_request={})]:
        client.patch=patch
        try: await call(dict(operation='social-check',profile='summer',session='social'))
        except ValueError as error: assert str(error)=='permission_denied'
        else: raise AssertionError('unsafe session accepted')
    import types, tempfile
    from urllib.parse import urlsplit
    model=dict(provider='custom', default='qwen', base_url='http://127.0.0.1:11435')
    cfg=dict(model=model)
    sys.modules['yaml']=types.SimpleNamespace(safe_load=lambda _:cfg)
    sys.modules['PIL']=types.SimpleNamespace(Image=object())
    mode='native'
    sys.modules['agent.image_routing']=types.SimpleNamespace(decide_image_input_mode=lambda p,n,c:mode)
    client.patch=dict(provider='custom', model='qwen', launch_request=dict(source='tool',toolsets=[],ignore_rules=True,accept_hooks=False,max_turns=1,follow_profile_config=True))
    async def eligible():
        return (await call(dict(operation='social-vision',profile='summer',session='social')))['native']
    with tempfile.TemporaryDirectory() as root:
        env.update(asyncio=asyncio,home=pathlib.Path(root),urlsplit=urlsplit)
        (env['home']/'config.yaml').write_text('test')
        assert await eligible()
        for url in ('https://remote.test', 'https://127.0.0.1@remote.test', 'file:///private'):
            model['base_url']=url
            assert not await eligible()
        model['base_url']='http://localhost:1234'
        cfg['fallback_providers']=['cloud']
        assert not await eligible()
        del cfg['fallback_providers']
        client.patch['model']='other'
        assert not await eligible()
        client.patch['model']='qwen'
        mode='auxiliary'
        assert not await eligible()
    assert not any(name in ('prompt.submit','session.list','session.transcript') for name,args in client.calls)
asyncio.run(check());print('verified')
`,
      new URL('../src/hermes-native-client.ts', import.meta.url).pathname,
    ],
    { encoding: 'utf8' },
  )
  expect(result.trim()).toBe('verified')
})
it('validates transcript pages and refuses a different session', async () => {
  const page = { session: 'bot', cursor: 'next', reset: false, rows: [] }
  const rpc = vi.fn().mockResolvedValue(page)
  const client = new HermesNativeClient(config, rpc)
  expect(await client.transcript('bot', 'previous')).toEqual(page)
  expect(rpc).toHaveBeenCalledWith({ operation: 'transcript', session: 'bot', cursor: 'previous' })
  expect(await client.recent('bot')).toEqual({ session: 'bot', rows: [] })
  expect(rpc).toHaveBeenLastCalledWith({ operation: 'recent', session: 'bot' })
  rpc.mockResolvedValue({ ...page, session: 'other' })
  await expect(client.recent('bot')).rejects.toThrow()
  await expect(client.transcript('bot')).rejects.toThrow()
  rpc.mockResolvedValue({
    ...page,
    rows: [{ id: '1', role: 'tool', text: 'secret', timestamp: 1 }],
  })
  await expect(client.transcript('bot')).rejects.toThrow()
})

it('projects native display text without tool results, reasoning or arbitrary metadata', () => {
  const result = execFileSync(
    'python3',
    [
      '-c',
      String.raw`
import ast, asyncio, pathlib, sys, json
source = pathlib.Path(sys.argv[1]).read_text().split('const BRIDGE = String.raw\x60', 1)[1].split('\x60', 1)[0]
node = next(n for n in ast.walk(ast.parse(source)) if isinstance(n, ast.AsyncFunctionDef) and n.name == 'dispatch')
base = {'row_kind': 'message', 'role': 'user', 'row_id': 1, 'text': 'Hello', 'timestamp': 123}
class Client:
    async def rpc(self, name, **args):
        assert name == 'session.transcript'
        if 'heard_window' in args:
            assert args['heard_window'] is True and args['order']=='oldest' and args['limit']==100
            assert not hasattr(self, 'rejected')
            self.rejected=True
            raise ValueError('invalid_params')
        assert args == ({'session_id': 'bot', 'order': 'oldest', 'limit': 25, 'inline_images': False, 'cursor': 'previous'} if args['order'] == 'oldest' else {'session_id': 'bot', 'order': 'latest', 'limit': 100, 'inline_images': False})
        return self.page
client = Client()
client.page = {'session_id': 'bot', 'next_cursor': 'next', 'reset': False, 'rows': [
    dict(base, display_metadata={'submission_id': 'heard-job', 'private': 'secret'}, images=['secret']),
    dict(base, row_id=2, role='assistant', text='Answer', reasoning='secret', tool_calls=['secret']),
    dict(base, role='tool', text='secret'), dict(base, role='system', text='secret'),
    dict(base, text=''),
]}
scope = {'client': client, 'json': json, 'window_options': {'heard_window': True}}
exec(compile(ast.Module(body=[node], type_ignores=[]), '<native-dispatch>', 'exec'), scope)
def run(): return asyncio.run(scope['dispatch']({'operation': 'transcript', 'session': 'bot', 'cursor': 'previous'}))
assert run() == {'session': 'bot', 'cursor': 'next', 'reset': False, 'caughtUp': False, 'rows': [
    {'id': '1', 'role': 'user', 'text': 'Hello', 'timestamp': 123, 'submissionId': 'heard-job'},
    {'id': '2', 'role': 'assistant', 'text': 'Answer', 'timestamp': 123},
]}
assert client.rejected and not scope['window_options']
client.page['rows'] = [dict(base, truncated=True)]
assert 'Long message truncated' in run()['rows'][0]['text']
for bad in [dict(base, timestamp=True)]:
    client.page['rows'] = [bad]
    try: run()
    except ValueError: pass
    else: raise AssertionError('Unsafe row accepted')
client.page['rows'] = [dict(base, display_kind='hidden')]
assert run()['rows'] == []
client.page['rows'] = [
    dict(base, row_id=None, role='tool', name='read_file', tool_call_id='tool-1', text='private result'),
    dict(base, row_id=None, row_kind='compaction', text='private summary'),
]
activity = run()['rows']
assert [r['text'] for r in activity] == ['Used read_file', 'Context compacted in Hermes.']
assert all(r['id'].startswith('activity:') and r['kind'] == 'activity' for r in activity)
assert activity[0]['id'] != activity[1]['id']
assert run()['rows'] == activity
# Simulate a window-capable gateway keeping a call's tool results on the same page.
scope['window_options']={'heard_window':True}
async def accepted(name, **args):
    assert args['heard_window'] and args['limit']==100 and args['order']=='oldest'
    return client.page
previous_rpc=client.rpc
previous_rows=client.page['rows']
client.rpc=accepted
tools=[dict(base, role='tool', name='read_file')]*64
client.page['rows'] = [dict(base,row_id=i) for i in range(100)] + tools
assert len(run()['rows']) == 100
client.page['rows']=tools
only_tools=run()
assert not only_tools['rows'] and not only_tools['caughtUp']
client.page['rows']=[]
assert run()['caughtUp']
scope['window_options'].clear()
client.rpc=previous_rpc
client.page['rows']=previous_rows
client.page['rows'].append(dict(base, row_id=3, text='Latest Desktop message'))
recent = asyncio.run(scope['dispatch']({'operation': 'recent', 'session': 'bot'}))
assert [r['text'] for r in recent['rows']] == ['Latest Desktop message']
client.page['session_id'] = 'other'
try: run()
except ValueError: pass
else: raise AssertionError('Wrong session accepted')
print('ok')
`,
      fileURLToPath(new URL('../src/hermes-native-client.ts', import.meta.url)),
    ],
    { encoding: 'utf8' },
  )
  expect(result.trim()).toBe('ok')
})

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

it('resets context in place and rejects a changed session id', async () => {
  const rpc = vi.fn().mockResolvedValue({ id: 'bot' })
  const client = new HermesNativeClient(config, rpc)
  await client.resetContext('bot', 'stable-reset')
  expect(rpc).toHaveBeenCalledWith({
    operation: 'reset-context',
    session: 'bot',
    key: 'stable-reset',
  })
  rpc.mockResolvedValue({ id: 'new-session' })
  await expect(client.resetContext('bot', 'stable-reset')).rejects.toThrow()
  expect('createSession' in client).toBe(false)
})

it('native Reset uses same-session refresh and compact, never session.create', () => {
  const result = execFileSync(
    'python3',
    [
      '-c',
      String.raw`
import ast, asyncio, pathlib, sys, types
source = pathlib.Path(sys.argv[1]).read_text().split('const BRIDGE = String.raw\x60', 1)[1].split('\x60', 1)[0]
node = next(n for n in ast.walk(ast.parse(source)) if isinstance(n, ast.AsyncFunctionDef) and n.name == 'dispatch')
refreshes = []
class Persistence:
    def __enter__(self): return self
    def __exit__(self, *args): pass
    @property
    def sessions(self): return self
    def request_prompt_refresh(self, session): refreshes.append(session)
sys.modules['persistence_assembly'] = types.SimpleNamespace(open_persistence=lambda scope, eager: Persistence(), profile_scope=lambda home: home)
class Client:
    def __init__(self): self.calls = []; self.session = 'bot'
    async def rpc(self, method, **args):
        self.calls.append((method,args))
        if method == 'session.list': return {'sessions': [{'session_id': self.session, 'title': 'Bot Chat'}]}
        if method == 'session.resume': return {'revision': 3, 'execution_generation': 2}
        if method == 'session.mutate': return {'operation':'compress', 'session_id': 'bot', 'revision': 4}
        raise AssertionError(method)
async def attach(session): assert session == 'bot'
client = Client()
scope = {'client':client, 'attach':attach, 'asyncio':asyncio, 'home':pathlib.Path('/profiles/demo')}
exec(compile(ast.Module(body=[node], type_ignores=[]), '<native-dispatch>', 'exec'), scope)
assert asyncio.run(scope['dispatch']({'operation':'reset-context','session':'bot','key':'stable-reset'})) == {'id':'bot'}
assert refreshes == ['bot']
assert ('session.mutate', {'_timeout':660, 'session_id':'bot','request_id':'stable-reset','expected_revision':3,'expected_generation':2,'operation':'compress','payload':{}}) in client.calls
client.session = 'different'
try: asyncio.run(scope['dispatch']({'operation':'reset-context','session':'bot','key':'stable-reset'}))
except ValueError: pass
else: raise AssertionError('accepted wrong session')
assert refreshes == ['bot']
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
        if name == 'session.info': return {'model': 'chosen', 'title': 'Bot Chat'}
        if name == 'session.list': return {'sessions':[{'session_id':'bot','title':'Bot Chat'}]}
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

it('projects complete questions and sends native generation-bound answers', async () => {
  const questions = [
    {
      id: 'q1',
      generation: 8,
      question: 'Which folders?',
      choices: ['Photos', 'Documents'],
      multiSelect: true,
    },
  ]
  const rpc = vi.fn().mockResolvedValue({ catalog: { pairs: [] }, approvals: [], questions })
  const client = new HermesNativeClient(config, rpc)
  expect((await client.controls('bot')).questions).toEqual(questions)
  rpc.mockResolvedValue({ status: 'resolved', prompt_id: 'q1' })
  await client.answer('bot', 'q1', 8, 'Photos, Documents')
  expect(rpc).toHaveBeenLastCalledWith({
    operation: 'answer',
    session: 'bot',
    promptId: 'q1',
    generation: 8,
    answer: 'Photos, Documents',
  })
  rpc.mockResolvedValue({ status: 'resolved', prompt_id: 'wrong' })
  await expect(client.answer('bot', 'q1', 8, '')).rejects.toThrow()
})

it('bridges desktop question batches with exact request identity and native skip semantics', () => {
  const result = execFileSync(
    'python3',
    [
      '-c',
      String.raw`
import ast, asyncio, json, pathlib, sys
source = pathlib.Path(sys.argv[1]).read_text().split('const BRIDGE = String.raw\x60', 1)[1].split('\x60', 1)[0]
node = next(n for n in ast.walk(ast.parse(source)) if isinstance(n, ast.AsyncFunctionDef) and n.name == 'dispatch')
class Client:
    generation = 4
    locked = {}
    calls = []
    async def rpc(self, name, **args):
        self.calls.append((name, args))
        if name == 'commands.catalog': return {}
        if name == 'session.resume': return {'execution_generation':self.generation, 'prompts':[{'kind':'clarify','prompt_id':'single','execution_generation':4,'question':'Single?', 'choices':['Yes'], 'multi_select':False}], 'open_requests':[{'id':'srq-test','method':'clarify','params':{'answers':self.locked,'questions':[{'qid':'q0','question':'Full question?', 'choices':['Photos, old', 'Documents'],'multi_select':True}]}}]}
        if name == 'session.info': return {}
        if name == 'session.list': return {'sessions':[{'session_id':'bot','title':'Bot Chat'}]}
        if name == 'runtime.describe': return {}
        if name == 'session.stats': return {}
        if name == 'clarify.lock': return {'status':'ok','remaining':[]}
        if name == 'clarify.respond': return {'status':'resolved','prompt_id':args['prompt_id']}
        raise AssertionError(name)
client = Client()
async def attach(session): pass
scope = {'client':client,'attached':set(),'asyncio':asyncio,'attach':attach,'json':json}
exec(compile(ast.Module(body=[node], type_ignores=[]), '<native-dispatch>', 'exec'), scope)
dispatch = scope['dispatch']
controls = asyncio.run(dispatch({'operation':'controls','session':'bot'}))
assert len(controls['questions']) == 2
prompt = controls['questions'][1]
assert prompt['question'] == 'Full question?' and prompt['choices'] == ['Photos, old','Documents']
for answer in ['["Photos, old","Documents"]', 'custom text', '']:
    asyncio.run(dispatch({'operation':'answer','session':'bot','promptId':prompt['id'],'generation':4,'answer':answer}))
    assert client.calls[-1] == ('clarify.lock', {'request_id':'srq-test','question_id':'q0','answer':answer or None})
client.locked = {'q0':'already answered'}
assert len(asyncio.run(dispatch({'operation':'controls','session':'bot'}))['questions']) == 1
for generation in [4, 3]:
    before = sum(name == 'clarify.lock' for name, args in client.calls)
    try:
        asyncio.run(dispatch({'operation':'answer','session':'bot','promptId':prompt['id'],'generation':generation,'answer':'Yes'}))
        raise AssertionError('accepted stale question')
    except ValueError: pass
    assert sum(name == 'clarify.lock' for name, args in client.calls) == before
asyncio.run(dispatch({'operation':'answer','session':'bot','promptId':'single','generation':4,'answer':'Yes'}))
assert client.calls[-1] == ('clarify.respond', {'session_id':'bot','execution_generation':4,'prompt_id':'single','answer':'Yes'})
print('ok')
`,
      fileURLToPath(new URL('../src/hermes-native-client.ts', import.meta.url)),
    ],
    { encoding: 'utf8' },
  )
  expect(result.trim()).toBe('ok')
})

it('survives Hermes bootstrap re-exec without consuming the pending probe or profile configuration', async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const source = await mkdtemp(join(tmpdir(), 'heard-hermes-reexec-'))
  const python = execFileSync('python3', ['-c', 'import sys; print(sys.executable)'], {
    encoding: 'utf8',
  }).trim()
  const client = new HermesNativeClient({ python, source, home: source })
  try {
    await mkdir(join(source, 'hermes_cli'))
    await mkdir(join(source, 'websockets', 'asyncio'), { recursive: true })
    for (const file of [
      'hermes_cli/__init__.py',
      'websockets/__init__.py',
      'websockets/asyncio/__init__.py',
    ])
      await writeFile(join(source, file), '')
    await writeFile(
      join(source, 'hermes_bootstrap.py'),
      `import os, sys\nif not os.environ.get('HEARD_TEST_REEXEC'):\n    os.environ['HEARD_TEST_REEXEC'] = '1'\n    os.execv(sys.executable, sys.orig_argv)\n`,
    )
    await writeFile(
      join(source, 'hermes_cli/gateway_runtime.py'),
      `from types import SimpleNamespace\ndef discover_gateway_endpoint(home, timeout):\n    assert str(home) == ${JSON.stringify(source)}\n    return SimpleNamespace(state='ready', endpoint='local')\n`,
    )
    await writeFile(
      join(source, 'hermes_cli/gateway_client.py'),
      `import asyncio\nGATEWAY_WS_PROTOCOL = 'test'\ndef _session_ticket(home, endpoint): return 'private-ticket'\ndef gateway_ws_target(endpoint, ticket): return 'ws://127.0.0.1:1', ['test']\nclass GatewayClient:\n    def __init__(self, ws): self.events = asyncio.Queue()\n    async def __aenter__(self): return self\n    async def __aexit__(self, *args): pass\n    async def rpc(self, method, **params):\n        if method == 'runtime.describe': return {'capabilities':['durable-admission-v1']}\n        if method == 'session.list': return {'sessions':[{'session_id':'bot', 'title':'Bot Chat'}]}\n        if method == 'session.resume':\n            assert params == {'session_id':'bot','omit_messages':True}\n            for seq,text in [(4000,'old'),(4001,'new')]:\n                await self.events.put({'params':{'session_id':'bot','type':'message.delta','seq':seq,'replay_epoch':'epoch','payload':{'text':text,'offset':0}}})\n            await asyncio.sleep(0)\n            return {'last_sequence':4000,'replay_epoch':'epoch','message_count':3867,'running':True}\n        raise ValueError('unexpected method')\n`,
    )
    await writeFile(
      join(source, 'websockets/asyncio/client.py'),
      `class connect:\n    def __init__(self, *args, **kwargs): self.subprotocol = 'test'\n    async def __aenter__(self): return self\n    async def __aexit__(self, *args): pass\n`,
    )
    await client.probe()
    expect(await client.botSession()).toBe('bot')
    // A large chat starts at the snapshot watermark and consumes events received during attach.
    // The gateway fixture rejects any replay or transcript request.
    await expect(client.live('bot')).resolves.toMatchObject({ active: true, text: 'new' })
    // The same process can serve multiple requests after its bootstrap restart.
    await client.probe()
  } finally {
    client.close()
    await rm(source, { recursive: true, force: true })
  }
})

it('cancels the exact persisted admission and rejects unrelated cancellation receipts', async () => {
  const rpc = vi.fn().mockResolvedValue({ ...receipt, status: 'terminal', outcome: 'interrupted' })
  const client = new HermesNativeClient(config, rpc)
  const id = JSON.stringify(['bot', 'admission'])
  expect((await client.cancel(id)).status).toBe('interrupted')
  expect(rpc).toHaveBeenCalledWith({ operation: 'cancel', session: 'bot', admission: 'admission' })
  rpc.mockResolvedValue({ ...receipt, admission_id: 'other' })
  await expect(client.cancel(id)).rejects.toThrow('different admission')
  rpc.mockResolvedValue({ ...receipt, session: 'other' })
  await expect(client.cancel(id)).rejects.toThrow()
})

it('native cancellation never interrupts a successor or clears unknown execution', () => {
  const result = execFileSync(
    'python3',
    [
      '-c',
      String.raw`
import ast, asyncio, pathlib, sys
source = pathlib.Path(sys.argv[1]).read_text().split('const BRIDGE = String.raw\x60', 1)[1].split('\x60', 1)[0]
node = next(n for n in ast.walk(ast.parse(source)) if isinstance(n, ast.AsyncFunctionDef) and n.name == 'dispatch')
class Client:
    async def rpc(self, method, **args):
        assert args['session_id'] == 'bot'
        assert args['admission_id'] == 'original'
        self.calls.append(method)
        if method == 'prompt.cancel': return {}
        assert method == 'prompt.receipt'
        return {'admission_id': 'original', 'ref': {'session_id': 'bot'}, 'status': self.status, 'outcome': None}
client = Client()
async def attach(session): assert session == 'bot'
scope = {'client': client, 'attach': attach, 'pending_phase': {}, 'progress': {}}
exec(compile(ast.Module(body=[node], type_ignores=[]), '<native-dispatch>', 'exec'), scope)
for status in ('queued', 'started', 'unknown', 'terminal'):
    client.calls = []; client.status = status
    asyncio.run(scope['dispatch']({'operation':'cancel', 'session':'bot', 'admission':'original'}))
    assert ('prompt.cancel' in client.calls) == (status in ('queued', 'started'))
    assert client.calls[-1] == 'prompt.receipt'
print('ok')
`,
      fileURLToPath(new URL('../src/hermes-native-client.ts', import.meta.url)),
    ],
    { encoding: 'utf8' },
  )
  expect(result.trim()).toBe('ok')
})

it('projects live Desktop events, handles replay and UTF-16 offsets without exposing tool args or reasoning', () => {
  const result = execFileSync(
    'python3',
    [
      '-c',
      String.raw`
import ast, pathlib, sys
source = pathlib.Path(sys.argv[1]).read_text().split('const BRIDGE = String.raw\x60',1)[1].split('\x60',1)[0]
node = next(n for n in ast.walk(ast.parse(source)) if isinstance(n,ast.FunctionDef) and n.name=='display_event')
import asyncio, json
class Client:
    row={'session_id':'bot', 'title':'Bot Chat', 'resolved_id':'tip', 'message_count':0}
    async def rpc(self, method, **args):
        assert method=='session.list' and args=={'title':'Bot Chat','include_hidden':True}
        return {'sessions':[self.row]}
client=Client()
dispatch=next(n for n in ast.walk(ast.parse(source)) if isinstance(n,ast.AsyncFunctionDef) and n.name=='dispatch')
scope={'attached': {'bot'}, 'live_views': {}, 'live_sequences': {}, 'restoring_live': {}, 'session_activity': {}, 'client':client, 'json':json}
exec(compile(ast.Module(body=[node,dispatch],type_ignores=[]),'bridge','exec'),scope)
def revision():
    return asyncio.run(scope['dispatch']({'operation':'session'}))['sessions'][0].get('revision')
def send(seq, kind, payload={}, session='bot'):
    scope['display_event']({'session_id':session,'replay_epoch':'epoch','seq':seq,'type':kind,'payload':payload})
send(1,'message.start')
assert revision() is None
send(2,'message.delta',{'text':'Hi 😀', 'offset':0})
send(2,'message.delta',{'text':'Hi 😀', 'offset':0})
send(3,'message.delta',{'text':' there', 'offset':5})
assert scope['live_views']['bot']['text']=='Hi 😀 there'
send(4,'reasoning.delta',{'text':'private reasoning'})
send(5,'tool.start',{'name':'terminal','args':{'secret':'private payload'}})
assert scope['live_views']['bot']=={'text':'Hi 😀 there','active':True,'phase':'tool'}
send(6,'message.delta',{'text':'foreign'},session='other')
assert 'other' not in scope['live_views']
send(7,'message.interim',{'text':'Hi 😀 there'})
assert scope['live_views']['bot']['text']==''
send(8,'message.delta',{'text':'Final','offset':0})
send(9,'message.complete',{'text':'Final','reasoning':'secret'})
assert scope['live_views']['bot']=={'text':'Final','active':False,'phase':'saving'}
idle=revision()
assert idle and idle==revision()
client.row['resolved_id']='other'
assert revision()!=idle
client.row['resolved_id']='tip'
client.row['message_count']=1
assert revision()!=idle
client.row['message_count']=0
send(10,'message.complete',{'text':'Final'})
assert revision()!=idle
del client.row['message_count']
assert revision() is None
client.row['message_count']=0
send(11,'session.replay_gap')
assert revision() is None
assert not scope['attached'] and not scope['live_views']
print('verified')
`,
      fileURLToPath(new URL('../src/hermes-native-client.ts', import.meta.url)),
    ],
    { encoding: 'utf8' },
  )
  expect(result.trim()).toBe('verified')
})

it('validates live snapshots and rejects a different session', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ session: 'bot', text: 'Hello', active: true, phase: 'replying' })
  const client = new HermesNativeClient(config, rpc)
  expect((await client.live('bot')).text).toBe('Hello')
  rpc.mockResolvedValue({ session: 'other', text: 'secret', active: true, phase: 'replying' })
  await expect(client.live('bot')).rejects.toThrow('different live session')
})

it('copies only explicit display-image references from the requested transcript session', () => {
  const result = execFileSync(
    'python3',
    [
      '-c',
      String.raw`
import ast, asyncio, pathlib, sys, tempfile, types
from pathlib import Path
source=Path(sys.argv[1]).read_text().split('const BRIDGE = String.raw\x60',1)[1].split('\x60',1)[0]
node=next(n for n in ast.walk(ast.parse(source)) if isinstance(n,ast.AsyncFunctionDef) and n.name=='dispatch')
files=types.ModuleType('hermes_cli.web_routers.files')
files._fs_regular_file=lambda path: (path,path.stat())
sys.modules['hermes_cli.web_routers.files']=files
fastapi=types.ModuleType('fastapi');fastapi.HTTPException=type('HTTPException',(Exception,),{})
sys.modules['fastapi']=fastapi
class Client:
    async def rpc(self, method, **args):
        assert method=='session.transcript' and args['heard_window'] is True
        return self.page
client=Client();scope={'client':client,'Path':Path,'display_images':{},'window_options':{'heard_window':True}}
exec(compile(ast.Module(body=[node],type_ignores=[]),'bridge','exec'),scope)
async def check():
    with tempfile.TemporaryDirectory() as root:
        path=Path(root)/'preview.png';path.write_bytes(b'\x89PNG\r\n\x1a\nfixture')
        client.page={'session_id':'bot','next_cursor':'end','reset':False,'rows':[
            {'row_id':1,'row_kind':'message','role':'user','text':'Look at this\n@image:"'+str(path)+'"','timestamp':1},
            {'row_id':2,'row_kind':'message','role':'assistant','text':'A prose path '+str(path),'timestamp':2},
        ]}
        call=scope['dispatch']
        page=await call({'operation':'transcript','session':'bot'})
        ref=page['rows'][0]['images'][0]['id']
        assert 'images' not in page['rows'][1]
        assert await call({'operation':'display-image','session':'other','key':ref}) is None
        assert await call({'operation':'display-image','session':'bot','key':str(path)}) is None
        assert (await call({'operation':'display-image','session':'bot','key':ref}))['mimetype']=='image/png'
        path.write_text('not an image')
        assert await call({'operation':'display-image','session':'bot','key':ref}) is None
        path.unlink()
        assert await call({'operation':'display-image','session':'bot','key':ref}) is None
asyncio.run(check());print('verified')
`,
      fileURLToPath(new URL('../src/hermes-native-client.ts', import.meta.url)),
    ],
    { encoding: 'utf8' },
  )
  expect(result.trim()).toBe('verified')
})

it('allows readiness recovery but rejects both lanes after shutdown, including late room checks', async () => {
  const rpc = vi.fn().mockResolvedValue({ sessions: [{ id: 'bot', title: 'Bot Chat' }] })
  const client = new HermesNativeClient(config, rpc, true)
  await client.resetBridge()
  await expect(client.botSession()).resolves.toBe('bot')
  let release!: () => void
  const room = new Promise<void>((resolve) => {
    release = resolve
  })
  const late = room.then(() => client.botSession())
  const queued = client.botSession()
  const closing = client.close()
  release()
  await expect(queued).rejects.toThrow('native_connection_failed')
  await expect(late).rejects.toThrow('native_connection_failed')
  await closing
  await client.resetBridge()
  await expect(client.controls('bot')).rejects.toThrow('native_connection_failed')
  expect(rpc).toHaveBeenCalledTimes(1)
})
