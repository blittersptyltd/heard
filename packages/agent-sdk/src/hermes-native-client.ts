import { HermesStartupError, nativeStartupFailure } from './hermes-startup.js'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import type { Duplex } from 'node:stream'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { hermesTranscriptSchema, hermesLiveSchema } from './hermes-transcript.js'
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

class NativeRefusal extends Error {
  constructor(
    message: string,
    readonly reusable = false,
  ) {
    super(message)
  }
}
const absolutePath = z.string().min(1).refine(isAbsolute)
export const MAX_SOCIAL_IMAGE_BYTES = 16 * 1024 * 1024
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
    | 'social-vision'
    | 'transcript'
    | 'recent'
    | 'live'
    | 'display-image'
    | 'reset-context'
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
  socialImages?: string[]
  maxEdge?: number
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
async def run(incoming, wire):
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
            live_views = {}
            live_sequences = {}
            session_activity = {}
            restoring_live = {}
            display_images = {}
            window_options = {'heard_window': True}
            def display_event(event):
                session = event.get('session_id')
                if session in restoring_live:
                    restoring_live[session].append(event)
                    if len(restoring_live[session]) > 1000:
                        restoring_live[session] = [{'session_id': session, 'type': 'session.replay_gap'}]
                    return
                if session not in attached:
                    return
                kind, payload = event.get('type'), event.get('payload') or {}
                if kind == 'session.replay_gap':
                    attached.discard(session)
                    live_views.pop(session, None)
                    live_sequences.pop(session, None)
                    return
                sequence = event.get('seq')
                epoch = event.get('replay_epoch')
                previous = live_sequences.get(session)
                if isinstance(sequence, int):
                    if previous and previous[0] == epoch and sequence <= previous[1]:
                        return
                    if previous and previous[0] != epoch:
                        live_views.pop(session, None)
                    live_sequences[session] = (epoch, sequence)
                view = live_views.setdefault(session, {'text': '', 'active': False, 'phase': 'working'})
                if (kind or '').startswith('message.') or kind in ('session.reset', 'session.interrupted'):
                    import time
                    session_activity[session] = time.monotonic_ns()
                if kind == 'message.start':
                    view.update(text='', active=True, phase='working')
                elif kind == 'message.delta':
                    text = payload.get('text')
                    if isinstance(text, str) and text:
                        offset = payload.get('offset')
                        current = view['text'].encode('utf-16-le')
                        if isinstance(offset, int) and offset != len(current) // 2:
                            # Gaps/replays are recovered from the authoritative transcript.
                            return
                        view.update(text=(view['text'] + text)[:16000], active=True, phase='replying')
                    elif text is None:
                        view.update(text='', phase='working')
                elif kind == 'message.interim':
                    view.update(text='', active=True, phase='working')
                elif kind == 'message.complete':
                    # Keep the final streamed text until its durable transcript arrives.
                    if isinstance(payload.get('text'), str) and payload['text']:
                        view['text'] = payload['text'][:16000]
                    view.update(active=False, phase='saving')
                elif kind in ('tool.start', 'tool.started'):
                    view.update(active=True, phase='tool')
                elif kind in ('tool.complete', 'tool.completed'):
                    view['phase'] = 'working'
                elif kind == 'approval.request':
                    view.update(active=True, phase='approval')
                elif kind == 'clarify.request':
                    view.update(active=True, phase='input')
            async def consume():
                while True:
                    frame = await client.events.get()
                    event = frame.get('params') or {}
                    display_event(event)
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
                if session in attached:
                    return
                # Subscribe at the live edge. Saved replies are imported by the paged transcript
                # worker. Never reconstruct a fresh connection by replaying Bot Chat from zero.
                restoring_live[session] = []
                try:
                    snapshot = await client.rpc('session.resume', session_id=session, omit_messages=True)
                    for prompt in snapshot.get('prompts', []):
                        if prompt.get('kind') in ('approval', 'clarify'):
                            pending_phase[session] = (prompt.get('execution_generation'), 'approval' if prompt['kind'] == 'approval' else 'input')
                    live_views[session] = {'text': '', 'active': bool(snapshot.get('running')), 'phase': 'working'}
                    if isinstance(snapshot.get('last_sequence'), int):
                        live_sequences[session] = (snapshot.get('replay_epoch'), snapshot['last_sequence'])
                    import time
                    session_activity[session] = time.monotonic_ns()
                    attached.add(session)
                    for event in restoring_live.pop(session):
                        display_event(event)
                    return snapshot
                finally:
                    restoring_live.pop(session, None)
            async def dispatch(request):
                op = request['operation']
                if op in ('social-probe', 'social-session', 'social-check', 'social-vision'):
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
                    if op == 'social-vision':
                        # The gateway socket is local even for cloud profiles. Check the
                        # selected model separately and never invoke an auxiliary vision API.
                        def local_vision():
                            import yaml
                            from PIL import Image
                            from agent.image_routing import decide_image_input_mode
                            cfg = yaml.safe_load((home / 'config.yaml').read_text())
                            model = cfg['model']
                            endpoint = urlsplit(model['base_url'])
                            provider, name = model['provider'], model['default']
                            if (provider not in ('custom', 'ollama', 'lmstudio', 'lm-studio', 'llamacpp', 'llama.cpp')
                                or endpoint.scheme not in ('http', 'https')
                                or endpoint.hostname not in ('127.0.0.1', 'localhost', '::1')
                                or endpoint.username or endpoint.password
                                or cfg.get('fallback_providers') or cfg.get('fallback_model')
                                or info.get('provider') != provider or info.get('model') != name
                                or info.get('api_mode') == 'codex_app_server'
                                or not launch.get('follow_profile_config')):
                                return False
                            return decide_image_input_mode(provider, name, cfg) == 'native'
                        try:
                            return {'native': await asyncio.to_thread(local_vision)}
                        except Exception:
                            return {'native': False}
                    return {'id': session, 'isolated': True}
                if op == 'probe':
                    result = await client.rpc('runtime.describe')
                    return {'capabilities': result.get('capabilities', [])}
                if op == 'session':
                    result = await client.rpc('session.list', title='Bot Chat', include_hidden=True)
                    sessions = []
                    for r in result.get('sessions', []):
                        sid, tip, count = r.get('session_id'), r.get('resolved_id'), r.get('message_count')
                        item = {'id': sid, 'title': r.get('title')}
                        # Only skip a read with a live subscription. Reattachment changes the
                        # activity stamp even when the gateway resumes at the same sequence.
                        if (sid in attached and not live_views.get(sid, {}).get('active', True)
                                and isinstance(tip, str) and tip and type(count) is int and count >= 0):
                            item['revision'] = json.dumps([tip, count, session_activity[sid]])
                        sessions.append(item)
                    return {'sessions': sessions}
                if op == 'live':
                    session = request['session']
                    await attach(session)
                    return {'session': request['session'], **live_views.get(request['session'], {'text': '', 'active': False, 'phase': 'working'})}
                if op == 'display-image':
                    # Only refs previously read from this exact session's display transcript.
                    # The caller cannot nominate a filesystem path.
                    path = display_images.get((request['session'], request['key']))
                    if path is None:
                        return None
                    import base64
                    from hermes_cli.web_routers.files import _fs_regular_file
                    from fastapi import HTTPException
                    try:
                        target, stat = _fs_regular_file(Path(path))
                        if stat.st_size > 5 * 1024 * 1024:
                            return None
                        with target.open('rb') as file:
                            data = file.read(5 * 1024 * 1024 + 1)
                        if len(data) > 5 * 1024 * 1024:
                            return None
                        mime = ('image/png' if data.startswith(b'\x89PNG\r\n\x1a\n') else
                            'image/jpeg' if data.startswith(b'\xff\xd8\xff') else
                            'image/gif' if data[:6] in (b'GIF87a', b'GIF89a') else
                            'image/webp' if data[:4] == b'RIFF' and data[8:12] == b'WEBP' else None)
                        return {'data': base64.b64encode(data).decode(), 'mimetype': mime} if mime else None
                    except (OSError, ValueError, HTTPException):
                        return None
                if op in ('transcript', 'recent'):
                    # Use the recent reader's page size on window-capable gateways.
                    # The server also enforces its projected JSON byte ceiling.
                    options = window_options if op == 'transcript' else {}
                    params = {'session_id': request['session'], 'order': 'latest' if op == 'recent' else 'oldest', 'limit': 100 if op == 'recent' or options else 25, 'inline_images': False}
                    if request.get('cursor'):
                        params['cursor'] = request['cursor']
                    try:
                        page = await client.rpc('session.transcript', **params, **options)
                    except ValueError as exc:
                        if not options or (str(exc) != 'invalid_params' and getattr(exc, 'code', None) != -32602):
                            raise
                        # Unmodified gateways reject the optional seek. Negotiate once.
                        window_options.clear()
                        params['limit'] = 25
                        page = await client.rpc('session.transcript', **params)
                    if page.get('session_id') != request['session']:
                        raise ValueError('request_failed')
                    rows = []
                    for position, row in enumerate(page.get('rows', [])):
                        if row.get('display_kind') == 'hidden':
                            continue
                        role, text = row.get('role'), row.get('text')
                        activity = None
                        if row.get('row_kind') == 'compaction':
                            role, text, activity = 'assistant', 'Context compacted in Hermes.', 'activity'
                        elif role == 'tool':
                            name = row.get('name')
                            if not isinstance(name, str) or not name:
                                continue
                            role, text, activity = 'assistant', 'Used ' + name[:200], 'activity'
                        elif row.get('row_kind') != 'message' or role not in ('user', 'assistant'):
                            continue
                        # Hermes can append tool results beyond the row limit.
                        # Neither bounded reader displays these. caughtUp below
                        # still uses the original page, even for all-tool pages.
                        if (op == 'recent' or options) and activity:
                            continue
                        if not isinstance(text, str) or not text.strip():
                            continue
                        timestamp, row_id = row.get('timestamp', 0), row.get('row_id')
                        if timestamp is None:
                            timestamp = 0
                        if type(timestamp) not in (int, float) or timestamp < 0:
                            raise ValueError('request_failed')
                        if type(row_id) is not int:
                            if not activity or row_id is not None:
                                raise ValueError('request_failed')
                            # Hermes display-only tool/compaction rows need not have a stored
                            # message ID. The page cursor and position identify them on retry.
                            import hashlib
                            row_id = 'activity:' + hashlib.sha256(json.dumps([
                                request['session'], request.get('cursor'), position,
                                row.get('row_kind'), timestamp, row.get('tool_call_id'), text,
                            ], separators=(',', ':')).encode()).hexdigest()
                        if row.get('truncated') or len(text) > 500000:
                            text = text[:499800] + '\n\n[Long message truncated. Open Hermes Desktop for the full message.]'
                        item = {'id': str(row_id), 'role': role, 'text': text, 'timestamp': timestamp}
                        if activity:
                            item['kind'] = activity
                        if '@image:' in text or 'MEDIA:' in text:
                            import re, hashlib
                            refs = []
                            # Same explicit display directives used by Desktop. Never expand a
                            # path mentioned in prose, a tool result, a URL or a model instruction.
                            pattern = r'(?m)(?:^|(?<=\())(?:@image:|MEDIA:)(\x60[^\x60\n]+\x60|"[^"\n]+"|\x27[^\x27\n]+\x27|/[^\n)]+)'
                            for match in re.finditer(pattern, text):
                                value = match[1].strip().strip('\x60"\x27')
                                path = Path(value)
                                if not path.is_absolute() or path.suffix.lower() not in ('.png', '.jpg', '.jpeg', '.gif', '.webp'):
                                    continue
                                identity = hashlib.sha256((request['session'] + ':' + str(row_id) + ':' + value).encode()).hexdigest()
                                display_images[(request['session'], identity)] = value
                                refs.append({'id': identity, 'reference': match[0]})
                                if len(refs) == 4:
                                    break
                            if refs:
                                item['images'] = refs
                            while len(display_images) > 1000:
                                del display_images[next(iter(display_images))]
                        submission = (row.get('display_metadata') or {}).get('submission_id')
                        if isinstance(submission, str):
                            item['submissionId'] = submission
                        rows.append(item)
                    return {'session': page['session_id'], 'cursor': page['next_cursor'], 'reset': page['reset'], 'rows': rows, 'caughtUp': not page.get('rows')}
                if op == 'reset-context':
                    # Never use session.create for a Bot Chat reset. Validate before any mutation.
                    sessions = await client.rpc('session.list', title='Bot Chat', include_hidden=True)
                    rows = sessions.get('sessions', [])
                    if len(rows) != 1 or rows[0].get('title') != 'Bot Chat' or rows[0].get('session_id') != request['session']:
                        raise ValueError('permission_denied')
                    await attach(request['session'])
                    # Same official persistence operation used by hermes sessions refresh-prompts.
                    # Scoped to this exact session/profile; it rebuilds SOUL and skills on the next turn.
                    from persistence_assembly import open_persistence, profile_scope
                    def refresh():
                        with open_persistence(profile_scope(home=home), eager=True) as persistence:
                            persistence.sessions.request_prompt_refresh(request['session'])
                    await asyncio.to_thread(refresh)
                    snapshot = await client.rpc('session.resume', session_id=request['session'], omit_messages=True)
                    # The same revision/generation-fenced compact operation used by Hermes Desktop.
                    # A busy or failed mutation is an error, never a textual 'exec' acknowledgement.
                    result = await client.rpc('session.mutate', _timeout=660, session_id=request['session'],
                        request_id=request['key'], expected_revision=snapshot['revision'],
                        expected_generation=snapshot['execution_generation'], operation='compress', payload={})
                    if (result.get('session_id') != request['session'] or result.get('operation') != 'compress'
                        or type(result.get('revision')) is not int or result.get('status') == 'noop'):
                        raise ValueError('request_failed')
                    sessions = await client.rpc('session.list', title='Bot Chat', include_hidden=True)
                    rows = sessions.get('sessions', [])
                    if len(rows) != 1 or rows[0].get('title') != 'Bot Chat' or rows[0].get('session_id') != request['session']:
                        raise ValueError('request_failed')
                    return {'id': request['session']}
                initial = await attach(request['session'])
                if op == 'controls':
                    catalog = await client.rpc('commands.catalog', session_id=request['session'])
                    snapshot = initial or await client.rpc('session.resume', session_id=request['session'], omit_messages=True)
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
                    bots = (await client.rpc('session.list', title='Bot Chat', include_hidden=True)).get('sessions', [])
                    session = {'id': request['session'], 'canStartFresh': len(bots) == 1 and bots[0].get('title') == 'Bot Chat' and bots[0].get('session_id') == request['session']}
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
                    staged_social = []
                    try:
                        if request.get('socialImages'):
                            # Revalidate at admission. Only paths created here can reach the
                            # isolated turn. Hermes retains its own native input on admission.
                            vision = await dispatch(dict(operation='social-vision', session=request['session'], profile=request['profile']))
                            if not vision['native']:
                                raise ValueError('permission_denied')
                            from PIL import Image
                            from hermes_constants import get_hermes_dir
                            from tui_gateway.prompt_attachments import stage_image_bytes
                            folder = get_hermes_dir('cache/images', 'image_cache', home=home).resolve()
                            if not folder.is_relative_to(home):
                                raise ValueError('permission_denied')
                            def preview(data):
                                import io, base64
                                from PIL import Image, ImageOps
                                with Image.open(io.BytesIO(base64.b64decode(data, validate=True)),
                                                formats=['JPEG','PNG','GIF','WEBP','AVIF']) as source:
                                    if source.width * source.height > 24000000:
                                        raise ValueError('invalid_attachment')
                                    edge = request['maxEdge']
                                    source.thumbnail((edge, edge))
                                    rgba = ImageOps.exif_transpose(source).convert('RGBA')
                                    rgb = Image.new('RGB', rgba.size, 'white')
                                    rgb.paste(rgba, mask=rgba.getchannel('A'))
                                    buf = io.BytesIO()
                                    rgb.save(buf, 'JPEG', quality=84)
                                    return stage_image_bytes(folder, buf.getvalue(), '.jpg', prefix='heard_social')
                            for encoded in request['socialImages']:
                                try:
                                    path = await asyncio.to_thread(preview, encoded)
                                except (ValueError, OSError, SyntaxError, KeyError, Image.DecompressionBombError):
                                    continue
                                staged_social.append(path)
                            if staged_social:
                                extra = {'attachments': [{'path': str(path), 'mime': 'image/jpeg'} for path in staged_social]}
                        result = await client.rpc('prompt.submit', session_id=request['session'], text=request['text'], submission_id=request['key'], **extra)
                    finally:
                        for path in staged_social:
                            with contextlib.suppress(OSError):
                                path.unlink(missing_ok=True)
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
                    line = await asyncio.to_thread(incoming.readline)
                    if not line:
                        break
                    try:
                        result = await dispatch(json.loads(line))
                    except Exception as exc:
                        reasons = {'invalid_params', 'permission_denied', 'busy', 'idempotency_conflict', 'request_failed', 'invalid_attachment', 'session_busy', 'not_found', 'stale_generation', 'revision_conflict', 'unsupported_command', 'stale_prompt'}
                        reason = str(exc) if str(exc) in reasons else 'native_request_failed'
                        if isinstance(exc, asyncio.TimeoutError):
                            reason = 'native_response_timeout'
                        reader = getattr(client, 'reader', None)
                        reusable = (reason in reasons and getattr(ws, 'close_code', None) is None
                                    and reader is not None and not reader.done())
                        result = {'error': reason, 'reusable': reusable}
                    print(json.dumps(result), file=wire, flush=True)
            finally:
                consumer.cancel()

async def main():
    if sys.argv[3:] == ['background']:
        # Each lane owns a ticket, socket, subscription state and response pipe.
        # Only the Python interpreter and imported libraries are shared.
        import os
        with os.fdopen(3, 'r', encoding='utf-8') as commands, os.fdopen(4, 'w', encoding='utf-8') as results:
            await asyncio.gather(run(sys.stdin, wire), run(commands, results))
    else:
        await run(sys.stdin, wire)

try:
    with contextlib.redirect_stdout(sys.stderr):
        asyncio.run(main())
except (Exception, SystemExit) as exc:
    if stage == 'websocket' and getattr(getattr(exc, 'response', None), 'status_code', None) in (401, 403):
        stage = 'authentication'
    print(json.dumps({'error': 'native_' + stage + '_failed'}), file=wire, flush=True)
    sys.exit(1)

`

/** Native desktop transport; stable submissions share the existing Bot Chat. */
export class HermesNativeClient implements HermesTransport {
  readonly windowedHistory = true
  private rpc: NativeRpc
  private child?: ChildProcessWithoutNullStreams
  private lines?: AsyncIterator<string>
  private controlLines?: AsyncIterator<string>
  private started: Promise<unknown> = Promise.resolve()
  private exited: Promise<void> = Promise.resolve()
  private retiring: Promise<void> = Promise.resolve()
  private generation = 0
  private closed = false
  constructor(config: NativeConfig, rpc?: NativeRpc, background = false) {
    const parsed = nativeConfigSchema.parse(config)
    this.rpc =
      rpc ??
      (async (request) => {
        const generation = this.generation
        const timeout = new AbortController()
        let target: ChildProcessWithoutNullStreams | undefined
        try {
          if (this.child && (this.child.exitCode !== null || this.child.signalCode !== null))
            this.retire(this.child)
          await this.retiring
          if (generation !== this.generation)
            throw new HermesStartupError('native_connection_failed')
          if (!this.child) {
            const child = spawn(
              parsed.python,
              [
                '-I',
                '-u',
                '-c',
                BRIDGE,
                parsed.source,
                parsed.home,
                ...(background ? ['background'] : []),
              ],
              { stdio: background ? ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'] : 'pipe' },
            ) as ChildProcessWithoutNullStreams
            this.child = child
            this.exited = new Promise((resolve) => child.once('close', () => resolve()))
            child.stdin.on('error', () => this.retire(child))
            child.stderr.resume() // Never forward Hermes diagnostics, history or credentials.
            this.lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[
              Symbol.asyncIterator
            ]()
            if (background) {
              const input = child.stdio[3] as Duplex
              const output = child.stdio[4] as Duplex
              input.on('error', () => this.retire(child))
              output.on('error', () => this.retire(child))
              this.controlLines = createInterface({ input: output, crlfDelay: Infinity })[
                Symbol.asyncIterator
              ]()
            }
            this.started = once(child, 'spawn')
          }
          target = this.child
          await this.started
          if (!target || target !== this.child || generation !== this.generation)
            throw new HermesStartupError('native_connection_failed')
          const controls = background && request.operation === 'controls'
          const input = controls ? (target.stdio[3] as Duplex) : target.stdin
          const lines = controls ? this.controlLines : this.lines
          input.write(JSON.stringify(request) + '\n')
          const line = await Promise.race([
            lines!.next(),
            delay(request.operation === 'reset-context' ? 680_000 : 45_000, undefined, {
              signal: timeout.signal,
            }).then(() => {
              throw new NativeRefusal(
                'native_response_timeout: Hermes did not answer before the operation deadline. No fallback gateway was started.',
              )
            }),
          ])
          if (line.done)
            throw new NativeRefusal(
              'native_process_exited: Hermes Python exited before replying. Check the selected Python executable and installed Hermes source.',
            )
          if (
            line.value.length >
            (request.operation === 'display-image'
              ? 8_000_000
              : request.operation === 'transcript' || request.operation === 'recent'
                ? 4_000_000
                : 1_000_000)
          )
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
                  'native_response_timeout',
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
              'reusable' in result && result.reusable === true,
            )
          return result
        } catch (error) {
          if (!(error instanceof NativeRefusal && error.reusable)) this.retire(target)
          await this.retiring
          if (error instanceof HermesStartupError) throw error
          if (error instanceof NativeRefusal) {
            const code = error.message.split(':', 1)[0]!
            const mapped =
              code === 'native_protocol_unsupported_failed'
                ? 'native_protocol_unsupported'
                : code === 'native_nonlocal_gateway_failed'
                  ? 'native_nonlocal_gateway'
                  : code
            const failure = nativeStartupFailure(mapped)
            if (!failure) throw error
            failure.message += ` (operation: ${request.operation})`
            throw failure
          }
          if (['ENOENT', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? ''))
            throw new HermesStartupError('native_python_unavailable')
          throw new HermesStartupError('gateway_response_invalid')
        } finally {
          timeout.abort()
        }
      })
    // Transcript catch-up and live snapshots share this bridge. Serialize their
    // requests so neither consumes the other's response or fails during overlap.
    const execute = this.rpc
    const pending = { main: Promise.resolve(), controls: Promise.resolve() }
    this.rpc = (request) => {
      const generation = this.generation
      const lane = background && request.operation === 'controls' ? 'controls' : 'main'
      const result = pending[lane].then(() => {
        if (this.closed || generation !== this.generation)
          throw new HermesStartupError('native_connection_failed')
        return execute(request)
      })
      pending[lane] = result.then(
        () => undefined,
        () => undefined,
      )
      return result
    }
  }
  private retire(child: ChildProcessWithoutNullStreams | undefined) {
    if (!child || child !== this.child) return
    // The bridge is a disposable Python client. Its gateway and admitted turns run separately.
    // Keep the close barrier even if an old stdin error arrives while a new request is queued.
    this.retiring = this.exited
    this.child = undefined
    this.lines = undefined
    this.controlLines = undefined
    child.stdin.destroy()
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  // Readiness can recover on a fresh bridge. Shutdown is terminal, even for
  // readers that finish a room check and enqueue new work after close().
  close() {
    this.closed = true
    return this.resetBridge()
  }
  resetBridge() {
    this.generation++
    this.retire(this.child)
    return this.retiring
  }
  async probe() {
    const result = z
      .object({ capabilities: z.array(z.string()) })
      .parse(await this.rpc({ operation: 'probe' }))
    if (!result.capabilities.includes('durable-admission-v1'))
      throw new HermesStartupError('gateway_capabilities_unsupported')
  }
  async botSession() {
    return (await this.botSessionState()).id
  }
  async botSessionState() {
    const result = z
      .object({
        sessions: z.array(
          z.object({
            id: z.string().min(1),
            title: z.literal('Bot Chat'),
            revision: z.string().min(1).optional(),
          }),
        ),
      })
      .parse(await this.rpc({ operation: 'session' }))
    if (!result.sessions.length) throw new HermesStartupError('bot_chat_unavailable')
    if (result.sessions.length > 1) throw new HermesStartupError('bot_chat_ambiguous')
    return result.sessions[0]!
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
  async resetContext(session: string, requestId: string) {
    z.object({ id: z.literal(session) }).parse(
      await this.rpc({ operation: 'reset-context', session, key: requestId }),
    )
  }
  async displayImage(session: string, id: string) {
    return z
      .object({
        data: z.string().max(7_000_000),
        mimetype: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']),
      })
      .nullable()
      .parse(await this.rpc({ operation: 'display-image', session, key: id }))
  }

  async live(session: string) {
    const value = hermesLiveSchema.parse(await this.rpc({ operation: 'live', session }))
    if (value.session !== session) throw new Error('Hermes returned a different live session.')
    return value
  }

  async transcript(session: string, cursor?: string) {
    const page = hermesTranscriptSchema.parse(
      await this.rpc({ operation: 'transcript', session, ...(cursor ? { cursor } : {}) }),
    )
    if (page.session !== session) throw new Error('Hermes returned a different transcript.')
    return page
  }
  async recent(session: string) {
    const page = hermesTranscriptSchema
      .pick({ session: true, rows: true })
      .parse(await this.rpc({ operation: 'recent', session }))
    if (page.session !== session) throw new Error('Hermes returned a different recent session.')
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
  async socialVision(session: string, profile: string) {
    const result = await this.rpc({ operation: 'social-vision', session, profile })
    return z.object({ native: z.boolean() }).parse(result).native
  }

  async submitSocialImages(
    session: string,
    profile: string,
    text: string,
    key: string,
    images: Uint8Array[],
    compact: boolean,
  ) {
    if (
      !images.length ||
      images.length > MAX_CONTROL_IMAGES ||
      images.reduce((n, image) => n + image.length, 0) > MAX_SOCIAL_IMAGE_BYTES
    )
      throw new ControlMediaError('Social Chat image limit exceeded.')
    return this.receipt(
      await this.rpc({
        operation: 'submit',
        session,
        profile,
        text,
        key,
        socialImages: images.map((image) => Buffer.from(image).toString('base64')),
        maxEdge: compact ? 768 : 1280,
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
