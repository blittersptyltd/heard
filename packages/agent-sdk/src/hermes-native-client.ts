import { HermesStartupError, nativeStartupFailure } from './hermes-startup.js'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { hermesTranscriptSchema } from './hermes-transcript.js'
import {
  hermesImageSchema,
  hermesControlsSchema,
  hermesCommandResultSchema,
  MAX_CONTROL_IMAGES,
  MAX_CONTROL_IMAGE_BYTES,
  ControlMediaError,
  type HermesImage,
  type HermesRun,
  type HermesTransport,
} from './hermes-client.js'

// Reviewed canonical bot handlers; the generic catalogue also contains CLI-only commands.
// Keep this conservative until native discovery exposes execution capabilities.
const BOT_COMMANDS = new Set([
  'help',
  'commands',
  'status',
  'context',
  'version',
  'whoami',
  'title',
])
const commandCatalogSchema = z.object({
  pairs: z.array(z.tuple([z.string(), z.string()])).max(2000),
  canon: z.record(z.string(), z.string()).default({}),
  builtins: z.array(z.string()).default([]),
  skills: z.array(z.string()).default([]),
})
export function supportedBotCommands(value: unknown) {
  const catalog = commandCatalogSchema.parse(value)
  const builtins = new Set(catalog.builtins.map((name) => name.replace(/^\//, '')))
  const skills = new Set(catalog.skills.map((name) => name.replace(/^\//, '')))
  const seen = new Set<string>()
  return catalog.pairs
    .flatMap(([key, description]) => {
      const name = key.replace(/^\//, '')
      const canonical = (catalog.canon[name] ?? catalog.canon[key] ?? name).replace(/^\//, '')
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(name) || seen.has(name)) return []
      // Built-ins win over skills in Hermes. Never misclassify a colliding skill as executable.
      const supported =
        BOT_COMMANDS.has(name) ||
        (BOT_COMMANDS.has(canonical) && builtins.has(canonical)) ||
        (skills.has(name) &&
          !builtins.has(name) &&
          !builtins.has(canonical) &&
          canonical === name &&
          !['reload-mcp', 'approve', 'deny', 'always', 'cancel'].includes(name))
      if (!supported) return []
      seen.add(name)
      return [{ name, description: description.slice(0, 80) }]
    })
    .slice(0, 200)
}

class NativeRefusal extends Error {}
const absolutePath = z.string().min(1).refine(isAbsolute)
export const nativeConfigSchema = z.object({
  python: absolutePath,
  source: absolutePath,
  home: absolutePath,
})
type NativeConfig = z.infer<typeof nativeConfigSchema>
type NativeRequest = {
  operation:
    | 'social-probe'
    | 'social-session'
    | 'social-check'
    | 'transcript'
    | 'fresh'
    | 'probe'
    | 'session'
    | 'submit'
    | 'status'
    | 'cancel'
    | 'image'
    | 'controls'
    | 'command'
    | 'approve'
    | 'answer'
  session?: string
  cursor?: string
  text?: string
  key?: string
  admission?: string
  data?: string
  images?: HermesImage[]
  name?: string
  arg?: string
  promptId?: string
  generation?: number
  choice?: 'once' | 'deny'
  answer?: string
  profile?: string
}
export type NativeRpc = (request: NativeRequest) => Promise<unknown>

// Use the installed Hermes transport to mint a local socket ticket. Neither credentials nor
// tool results cross stdout. Transcript reads project display text only, on explicit request.
// No fallback gateway is started.
const BRIDGE = String.raw`
import sys, json, asyncio, contextlib
# Hermes bootstrap may exec into a managed Python. Arguments survive exec; consumed stdin does not.
# Do not read the command stream until bootstrap has finished.
request = {'source': sys.argv[1], 'home': sys.argv[2]}
sys.path.insert(0, request['source'])
wire = sys.stdout
stage = 'bootstrap'
async def run():
    global stage
    import hermes_bootstrap
    stage = 'imports'
    from pathlib import Path
    from hermes_cli.gateway_runtime import discover_gateway_endpoint
    from hermes_cli.gateway_client import GATEWAY_WS_PROTOCOL, GatewayClient, _session_ticket, gateway_ws_target
    from websockets.asyncio.client import connect
    home = Path(request['home']).resolve()
    stage = 'discovery'
    discovery = await asyncio.to_thread(discover_gateway_endpoint, home, timeout=5)
    if discovery.state != 'ready' or discovery.endpoint is None:
        raise ValueError('unavailable')
    try:
        ticket = await asyncio.to_thread(_session_ticket, home, discovery.endpoint)
    except PermissionError:
        stage = 'authentication'
        raise
    stage = 'websocket'
    url, protocols = gateway_ws_target(discovery.endpoint, ticket)
    from urllib.parse import urlsplit
    if urlsplit(url).hostname not in ('localhost', '127.0.0.1', '::1'):
        stage = 'nonlocal_gateway'
        raise ValueError('nonlocal')
    async with connect(url, subprotocols=protocols, open_timeout=10, max_size=8 * 1024 * 1024, proxy=None) as ws:
        if ws.subprotocol != GATEWAY_WS_PROTOCOL:
            stage = 'protocol_unsupported'
            raise ValueError('protocol')
        async with GatewayClient(ws) as client:
            progress = {}
            attached = set()
            pending_phase = {}
            async def consume():
                while True:
                    frame = await client.events.get()
                    event = frame.get('params') or {}
                    admission = event.get('admission_id')
                    if not admission:
                        continue
                    kind = event.get('type')
                    phase = None
                    if kind in ('tool.start', 'tool.started', 'tool.generating'):
                        name = str((event.get('payload') or {}).get('name') or (event.get('payload') or {}).get('tool') or '').lower()
                        phase = 'searching' if 'search' in name else 'reading' if any(word in name for word in ('read', 'fetch', 'browse', 'extract')) else 'tool'
                    elif kind in ('tool.complete', 'tool.completed', 'approval.settled', 'clarify.settled'):
                        phase = 'working'
                        pending_phase.pop(event.get('session_id'), None)
                    elif kind == 'approval.request':
                        phase = 'approval'
                    elif kind == 'clarify.request':
                        phase = 'input'
                    elif kind == 'message.delta' and isinstance((event.get('payload') or {}).get('text'), str) and (event.get('payload') or {}).get('text'):
                        phase = 'replying'
                    elif kind in ('reasoning.delta', 'thinking.delta') or kind == 'message.delta':
                        phase = 'working'
                    if phase:
                        progress[admission] = phase
                        if len(progress) > 100:
                            del progress[next(iter(progress))]
            consumer = asyncio.create_task(consume())
            async def attach(session):
                if session not in attached:
                    snapshot = await client.rpc('session.resume', session_id=session)
                    for prompt in snapshot.get('prompts', []):
                        if prompt.get('kind') in ('approval', 'clarify'):
                            pending_phase[session] = (prompt.get('execution_generation'), 'approval' if prompt['kind'] == 'approval' else 'input')
                    attached.add(session)
            async def dispatch(request):
                op = request['operation']
                if op in ('social-probe', 'social-session', 'social-check'):
                    description = await client.rpc('runtime.describe')
                    required = {'toolsets', 'ignore_rules', 'accept_hooks', 'max_turns', 'follow_profile_config'}
                    if not required <= set(description.get('session_create', {}).get('parameters', [])) or 'local-cli-create-v1' not in description.get('capabilities', []):
                        raise ValueError('unsupported_command')
                    if op == 'social-probe':
                        return {'supported': True}
                    if op == 'social-session':
                        snapshot = await client.rpc('session.create', profile=request['profile'], request_id=request['key'],
                            source='tool', toolsets=[], ignore_rules=True, accept_hooks=False, max_turns=1, follow_profile_config=True)
                        session = snapshot['stored_session_id']
                    else:
                        session = request['session']
                    info = await client.rpc('session.info', session_id=session)
                    launch = info.get('launch_request') or {}
                    if (info.get('profile_name') != request['profile'] or info.get('enabled_toolsets') != []
                        or info.get('tool_count') != 0 or launch.get('source') != 'tool'
                        or launch.get('toolsets') != [] or launch.get('ignore_rules') is not True
                        or launch.get('accept_hooks') is not False or launch.get('max_turns') != 1):
                        raise ValueError('permission_denied')
                    return {'id': session, 'isolated': True}
                if op == 'probe':
                    result = await client.rpc('runtime.describe')
                    return {'capabilities': result.get('capabilities', [])}
                if op == 'session':
                    result = await client.rpc('session.list', title='Bot Chat', include_hidden=True)
                    return {'sessions': [{'id': r.get('session_id'), 'title': r.get('title')} for r in result.get('sessions', [])]}
                if op == 'transcript':
                    params = {'session_id': request['session'], 'order': 'oldest', 'limit': 25, 'inline_images': False}
                    if request.get('cursor'):
                        params['cursor'] = request['cursor']
                    page = await client.rpc('session.transcript', **params)
                    if page.get('session_id') != request['session']:
                        raise ValueError('request_failed')
                    rows = []
                    for row in page.get('rows', []):
                        if row.get('row_kind') != 'message' or row.get('role') not in ('user', 'assistant'):
                            continue
                        # Hidden scaffolding and partial/oversized rows must never masquerade as complete messages.
                        if row.get('display_kind') == 'hidden' or row.get('truncated'):
                            raise ValueError('request_failed')
                        text, timestamp, row_id = row.get('text'), row.get('timestamp'), row.get('row_id')
                        if not isinstance(text, str) or not text.strip():
                            continue
                        if type(timestamp) not in (int, float) or timestamp <= 0 or type(row_id) is not int or len(text) > 500000:
                            raise ValueError('request_failed')
                        item = {'id': str(row_id), 'role': row['role'], 'text': text, 'timestamp': timestamp}
                        submission = (row.get('display_metadata') or {}).get('submission_id')
                        if isinstance(submission, str):
                            item['submissionId'] = submission
                        rows.append(item)
                    return {'session': page['session_id'], 'cursor': page['next_cursor'], 'reset': page['reset'], 'rows': rows}
                if op == 'fresh':
                    info = await client.rpc('session.info', session_id=request['session'])
                    description = await client.rpc('runtime.describe')
                    accepted = set(description.get('session_create', {}).get('parameters', []))
                    if 'local-cli-create-v1' not in description.get('capabilities', []):
                        raise ValueError('unsupported_command')
                    launch = {k: v for k, v in (info.get('launch_request') or {}).items()
                              if k in accepted and k not in {'request_id', 'title', 'messages', 'images', 'attachments', 'history', 'seed'}}
                    if info.get('cwd') and 'cwd' in accepted:
                        launch['cwd'] = info['cwd']
                    snapshot = await client.rpc('session.create', request_id=request['key'], **launch)
                    return {'id': snapshot['stored_session_id']}
                await attach(request['session'])
                if op == 'controls':
                    catalog = await client.rpc('commands.catalog', session_id=request['session'])
                    snapshot = await client.rpc('session.resume', session_id=request['session'], omit_messages=True)
                    attached.add(request['session'])
                    import re
                    command_catalog = {'pairs': catalog.get('pairs', []), 'canon': catalog.get('canon', {}), 'builtins': list(catalog.get('commands', {})), 'skills': list(catalog.get('skills', {}))}
                    questions = []
                    for p in snapshot.get('prompts', []):
                        if p.get('kind') == 'clarify':
                            questions.append({'id': p['prompt_id'], 'generation': p['execution_generation'],
                                'question': p.get('question', ''), 'choices': p.get('choices') or [],
                                'multiSelect': bool(p.get('multi_select'))})
                    for batch in snapshot.get('open_requests', []):
                        if batch.get('method') != 'clarify':
                            continue
                        params = batch.get('params') or {}
                        locked = params.get('answers') or {}
                        for q in params.get('questions', []):
                            if q['qid'] in locked:
                                continue
                            questions.append({'id': json.dumps(['batch', batch['id'], q['qid']], separators=(',', ':')),
                                'generation': snapshot['execution_generation'],
                                'question': q.get('question', ''), 'choices': q.get('choices') or [],
                                'multiSelect': bool(q.get('multi_select'))})
                    approvals = []
                    for p in snapshot.get('prompts', []):
                        if p.get('kind') != 'approval' or len(approvals) >= 5:
                            continue
                        detail = '\n'.join(str(p[k]) for k in ('description', 'command') if p.get(k)) or 'Hermes requests approval'
                        # A truncated or structured edit request is not enough context to approve.
                        full_review = len(detail) > 1000 or bool(p.get('edit'))
                        approvals.append({'id': p['prompt_id'], 'generation': p['execution_generation'],
                            'description': detail[:1000] + ('\nOpen Hermes to review the complete request.' if full_review else ''),
                            'choices': [] if full_review else [c for c in p.get('choices', []) if c in ('once', 'deny')]})
                    info = await client.rpc('session.info', session_id=request['session'])
                    description = await client.rpc('runtime.describe')
                    session = {'id': request['session'], 'canStartFresh': 'local-cli-create-v1' in description.get('capabilities', [])}
                    if isinstance(info.get('model'), str):
                        session['model'] = info['model'][:200]
                    # Optional runtime metrics must never disable commands or approvals.
                    try:
                        stats = await asyncio.wait_for(client.rpc('session.stats', session_id=request['session']), timeout=2)
                        used, limit = stats.get('context_tokens'), stats.get('context_length')
                        if type(used) is int and type(limit) is int and 0 <= used <= 9007199254740991 and 0 < limit <= 9007199254740991:
                            session['context'] = {'used': used, 'limit': limit}
                    except Exception:
                        pass
                    return {'catalog': command_catalog, 'approvals': approvals, 'questions': questions, 'session': session}
                if op == 'command':
                    result = await client.rpc('command.dispatch', session_id=request['session'], name=request['name'], arg=request['arg'])
                    return {k: v for k, v in result.items() if k in ('type', 'output', 'message', 'target') and v is not None}
                if op == 'answer':
                    if request['promptId'].startswith('["batch",'):
                        _, request_id, question_id = json.loads(request['promptId'])
                        snapshot = await client.rpc('session.resume', session_id=request['session'], omit_messages=True)
                        batch = next((b for b in snapshot.get('open_requests', []) if b.get('id') == request_id and b.get('method') == 'clarify'), None)
                        params = (batch or {}).get('params') or {}
                        if (snapshot.get('execution_generation') != request['generation'] or
                            question_id in (params.get('answers') or {}) or
                            not any(q.get('qid') == question_id for q in params.get('questions', []))):
                            raise ValueError('question_expired')
                        result = await client.rpc('clarify.lock', request_id=request_id, question_id=question_id, answer=request['answer'] or None)
                        if result.get('status') != 'ok':
                            raise ValueError('question_expired')
                        return {'status': 'resolved', 'prompt_id': request['promptId']}
                    return await client.rpc('clarify.respond', session_id=request['session'], execution_generation=request['generation'], prompt_id=request['promptId'], answer=request['answer'])
                if op == 'approve':
                    return await client.rpc('approval.respond', session_id=request['session'], execution_generation=request['generation'], prompt_id=request['promptId'], choice=request['choice'])
                if op == 'image':
                    result = await client.rpc('image.attach_bytes', session_id=request['session'], content_base64=request['data'])
                    # Some desktop versions stage in cache/images while admission still honours
                    # a populated legacy image_cache. Use Hermes's own resolver/stager, scoped
                    # to this explicit profile; never relocate arbitrary gateway-returned files.
                    from hermes_constants import get_hermes_dir
                    destination = get_hermes_dir('cache/images', 'image_cache', home=home).resolve()
                    staged = Path(result['path'])
                    if not destination.is_relative_to(home) or not staged.resolve().is_relative_to(home):
                        raise ValueError('nonlocal')
                    if staged.resolve().parent != destination:
                        import base64
                        from tui_gateway.prompt_attachments import stage_image_bytes
                        ext = {'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp'}[result['mime']]
                        data = base64.b64decode(request['data'].split(',', 1)[1], validate=True)
                        if not data or len(data) > 5 * 1024 * 1024:
                            raise ValueError('invalid_attachment')
                        staged = await asyncio.to_thread(stage_image_bytes, destination, data, ext, prefix='heard')
                    return {'path': str(staged), 'mime': result.get('mime')}
                if op == 'submit':
                    extra = {'attachments': request['images']} if request.get('images') else {}
                    result = await client.rpc('prompt.submit', session_id=request['session'], text=request['text'], submission_id=request['key'], **extra)
                elif op == 'cancel':
                    # The admission-targeted API fences a running turn by its own generation.
                    # Unknown execution is never cleared or treated as safely stopped.
                    receipt = await client.rpc('prompt.receipt', session_id=request['session'], admission_id=request['admission'])
                    if receipt.get('status') in ('queued', 'started'):
                        await client.rpc('prompt.cancel', session_id=request['session'], admission_id=request['admission'])
                    result = await client.rpc('prompt.receipt', session_id=request['session'], admission_id=request['admission'], include_result=True)
                elif op == 'status':
                    result = await client.rpc('prompt.receipt', session_id=request['session'], admission_id=request['admission'], include_result=True)
                else:
                    raise ValueError('operation')
                admission = result.get('admission_id')
                pending = pending_phase.get(request['session'])
                fallback = pending[1] if pending and pending[0] == result.get('execution_generation') else None
                return {'admission_id': admission, 'status': result.get('status'), 'outcome': result.get('outcome'),
                        'session': (result.get('ref') or {}).get('session_id'), 'progress': 'uncertain' if result.get('status') == 'unknown' else progress.get(admission, fallback),
                        'output': (result.get('result') or {}).get('final_response')}
            try:
                while True:
                    line = await asyncio.to_thread(sys.stdin.readline)
                    if not line:
                        break
                    try:
                        result = await dispatch(json.loads(line))
                    except Exception as exc:
                        reasons = {'invalid_params', 'permission_denied', 'busy', 'idempotency_conflict', 'request_failed', 'invalid_attachment', 'session_busy', 'not_found', 'stale_generation', 'revision_conflict', 'unsupported_command', 'stale_prompt'}
                        result = {'error': str(exc) if str(exc) in reasons else 'native_request_failed'}
                    print(json.dumps(result), file=wire, flush=True)
            finally:
                consumer.cancel()

try:
    with contextlib.redirect_stdout(sys.stderr):
        asyncio.run(run())
except (Exception, SystemExit) as exc:
    if stage == 'websocket' and getattr(getattr(exc, 'response', None), 'status_code', None) in (401, 403):
        stage = 'authentication'
    print(json.dumps({'error': 'native_' + stage + '_failed'}), file=wire, flush=True)
    sys.exit(1)

`

/** Native desktop transport; stable submissions share the existing Bot Chat. */
export class HermesNativeClient implements HermesTransport {
  private rpc: NativeRpc
  private child?: ChildProcessWithoutNullStreams
  private lines?: AsyncIterator<string>
  private busy = false
  constructor(config: NativeConfig, rpc?: NativeRpc) {
    const parsed = nativeConfigSchema.parse(config)
    this.rpc =
      rpc ??
      (async (request) => {
        if (this.busy) throw new Error('Concurrent native request refused.')
        this.busy = true
        const timeout = new AbortController()
        try {
          if (!this.child || this.child.exitCode !== null) {
            this.close()
            const child = spawn(
              parsed.python,
              ['-I', '-u', '-c', BRIDGE, parsed.source, parsed.home],
              { stdio: 'pipe' },
            )
            this.child = child
            child.stderr.resume() // Never forward Hermes diagnostics, history or credentials.
            this.lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[
              Symbol.asyncIterator
            ]()
            await once(child, 'spawn')
            child.stdin.on('error', () => this.close())
          }
          this.child.stdin.write(JSON.stringify(request) + '\n')
          const line = await Promise.race([
            this.lines!.next(),
            delay(45_000, undefined, { signal: timeout.signal }).then(() => {
              throw new NativeRefusal(
                'native_response_timeout: Hermes did not answer within 45 seconds. No fallback gateway was started.',
              )
            }),
          ])
          if (line.done)
            throw new NativeRefusal(
              'native_process_exited: Hermes Python exited before replying. Check the selected Python executable and installed Hermes source.',
            )
          if (line.value.length > (request.operation === 'transcript' ? 4_000_000 : 1_000_000))
            throw new Error('Invalid native response.')
          const result: unknown = JSON.parse(line.value)
          if (result && typeof result === 'object' && 'error' in result)
            throw new NativeRefusal(
              z
                .enum([
                  'invalid_params',
                  'permission_denied',
                  'busy',
                  'idempotency_conflict',
                  'request_failed',
                  'invalid_attachment',
                  'session_busy',
                  'not_found',
                  'stale_generation',
                  'revision_conflict',
                  'unsupported_command',
                  'stale_prompt',
                  'native_request_failed',
                  'native_connection_failed',
                  'native_bootstrap_failed',
                  'native_imports_failed',
                  'native_discovery_failed',
                  'native_websocket_failed',
                  'native_authentication_failed',
                  'native_protocol_unsupported_failed',
                  'native_nonlocal_gateway_failed',
                ])
                .catch('native_request_failed')
                .parse(result.error),
            )
          return result
        } catch (error) {
          this.close()
          if (error instanceof NativeRefusal) {
            const code = error.message.split(':', 1)[0]!
            const mapped =
              code === 'native_protocol_unsupported_failed'
                ? 'native_protocol_unsupported'
                : code === 'native_nonlocal_gateway_failed'
                  ? 'native_nonlocal_gateway'
                  : code
            throw nativeStartupFailure(mapped) ?? error
          }
          if (['ENOENT', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? ''))
            throw new HermesStartupError('native_python_unavailable')
          throw new HermesStartupError('gateway_response_invalid')
        } finally {
          timeout.abort()
          this.busy = false
        }
      })
  }
  close() {
    this.child?.stdin.end()
    this.child?.kill('SIGTERM')
    this.child = undefined
    this.lines = undefined
  }
  async probe() {
    const result = z
      .object({ capabilities: z.array(z.string()) })
      .parse(await this.rpc({ operation: 'probe' }))
    if (!result.capabilities.includes('durable-admission-v1'))
      throw new HermesStartupError('gateway_capabilities_unsupported')
  }
  async botSession() {
    const result = z
      .object({
        sessions: z.array(z.object({ id: z.string().min(1), title: z.literal('Bot Chat') })),
      })
      .parse(await this.rpc({ operation: 'session' }))
    if (!result.sessions.length) throw new HermesStartupError('bot_chat_unavailable')
    if (result.sessions.length > 1) throw new HermesStartupError('bot_chat_ambiguous')
    return result.sessions[0]!.id
  }
  private receipt(value: unknown, session: string): HermesRun {
    const result = z
      .object({
        admission_id: z.string().min(1),
        session: z.literal(session),
        status: z.enum(['queued', 'started', 'unknown', 'terminal']),
        outcome: z.string().nullable(),
        output: z.string().max(500_000).nullish(),
        progress: z
          .enum([
            'working',
            'searching',
            'reading',
            'tool',
            'approval',
            'input',
            'replying',
            'uncertain',
          ])
          .nullish(),
      })
      .parse(value)
    // Unknown execution is not a failure that may be resubmitted: keep polling this admission.
    const status =
      result.status === 'terminal'
        ? z.enum(['completed', 'failed', 'cancelled', 'interrupted']).parse(result.outcome)
        : result.status === 'unknown'
          ? 'running'
          : result.status
    return {
      run_id: JSON.stringify([session, result.admission_id]),
      status,
      ...(result.progress ? { progress: result.progress } : {}),
      ...(result.output && status === 'completed' ? { output: result.output } : {}),
    }
  }
  async createSession(session: string, requestId: string) {
    return z
      .object({ id: z.string().min(1).max(500) })
      .parse(await this.rpc({ operation: 'fresh', session, key: requestId })).id
  }
  async transcript(session: string, cursor?: string) {
    const page = hermesTranscriptSchema.parse(
      await this.rpc({ operation: 'transcript', session, ...(cursor ? { cursor } : {}) }),
    )
    if (page.session !== session) throw new Error('Hermes returned a different transcript.')
    return page
  }
  async controls(session: string) {
    const result = z
      .object({
        catalog: commandCatalogSchema,
        approvals: z.unknown(),
        questions: hermesControlsSchema.shape.questions,
        session: hermesControlsSchema.shape.session,
      })
      .parse(await this.rpc({ operation: 'controls', session }))
    return hermesControlsSchema.parse({
      session: result.session,
      commands: supportedBotCommands(result.catalog),
      approvals: result.approvals,
      questions: result.questions,
    })
  }
  async command(session: string, name: string, arg: string) {
    if (!(await this.controls(session)).commands.some((command) => command.name === name))
      throw new NativeRefusal('unsupported_command')
    return hermesCommandResultSchema.parse(
      await this.rpc({ operation: 'command', session, name, arg }),
    )
  }
  async answer(session: string, promptId: string, generation: number, answer: string) {
    z.object({
      status: z.enum(['resolved', 'already_resolved']),
      prompt_id: z.literal(promptId),
    }).parse(await this.rpc({ operation: 'answer', session, promptId, generation, answer }))
  }
  async approve(session: string, promptId: string, generation: number, choice: 'once' | 'deny') {
    z.object({
      status: z.enum(['resolved', 'already_resolved']),
      prompt_id: z.literal(promptId),
    }).parse(await this.rpc({ operation: 'approve', session, promptId, generation, choice }))
  }
  async stageImage(session: string, bytes: Uint8Array, mime: string): Promise<HermesImage> {
    if (
      !bytes.length ||
      bytes.length > MAX_CONTROL_IMAGE_BYTES ||
      !hermesImageSchema.shape.mime.safeParse(mime).success
    )
      throw new ControlMediaError('Use PNG, JPEG, GIF or WebP images up to 5 MB each.')
    const data = `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
    return hermesImageSchema.parse(await this.rpc({ operation: 'image', session, data }))
  }
  async submit(session: string, text: string, key: string, images?: HermesImage[]) {
    const attachments = images
      ? z.array(hermesImageSchema).max(MAX_CONTROL_IMAGES).parse(images)
      : undefined
    return this.receipt(
      await this.rpc({
        operation: 'submit',
        session,
        text,
        key,
        ...(attachments?.length ? { images: attachments } : {}),
      }),
      session,
    )
  }
  async probeSocial() {
    z.object({ supported: z.literal(true) }).parse(await this.rpc({ operation: 'social-probe' }))
  }
  async socialSession(profile: string, key: string): Promise<string> {
    return z
      .object({ id: z.string().min(1), isolated: z.literal(true) })
      .parse(await this.rpc({ operation: 'social-session', profile, key })).id
  }
  async checkSocial(session: string, profile: string) {
    const result = z
      .object({ id: z.literal(session), isolated: z.literal(true) })
      .parse(await this.rpc({ operation: 'social-check', session, profile }))
    return result.id
  }
  async status(runId: string) {
    return this.readRun(runId, 'status')
  }
  async cancel(runId: string) {
    return this.readRun(runId, 'cancel')
  }
  private async readRun(runId: string, operation: 'status' | 'cancel') {
    const [session, admission] = z
      .tuple([z.string().min(1), z.string().min(1)])
      .parse(JSON.parse(runId))
    const result = this.receipt(await this.rpc({ operation, session, admission }), session)
    if (result.run_id !== runId) throw new Error('Hermes returned a different admission.')
    return result
  }
}
