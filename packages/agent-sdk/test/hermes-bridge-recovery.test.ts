import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { HermesNativeClient } from '../src/hermes-native-client.js'

// Exercise a real OS child and the production timeout path without a 45-second test.
vi.mock('node:timers/promises', async (importOriginal) => {
  const timers = await importOriginal<typeof import('node:timers/promises')>()
  return {
    ...timers,
    setTimeout: (ms: number, value: undefined, options: { signal: AbortSignal }) =>
      timers.setTimeout(ms === 45_000 ? 1000 : ms, value, options),
  }
})

it('reaps a stalled bridge before a queued submission starts on its replacement', async () => {
  const home = await mkdtemp(join(tmpdir(), 'heard-native-timeout-'))
  const python = join(home, 'fixture-python')
  const client = new HermesNativeClient({ python, home, source: home })
  try {
    await writeFile(
      python,
      `#!/usr/bin/env python3
import json, os, pathlib, signal, sys, time
pidfile = pathlib.Path(sys.argv[-1]) / 'stalled.pid'
signal.signal(signal.SIGTERM, signal.SIG_IGN)
for line in sys.stdin:
    req = json.loads(line)
    if req['operation'] == 'live':
        pidfile.write_text(str(os.getpid()))
        time.sleep(10)
    elif req['operation'] == 'submit':
        pidfile.with_name('replacement.pid').write_text(str(os.getpid()))
        try:
            os.kill(int(pidfile.read_text()), 0)
        except ProcessLookupError:
            print(json.dumps({'admission_id':req['key'], 'session':req['session'], 'status':'queued', 'outcome':None}), flush=True)
        else:
            print('{"error":"busy"}', flush=True)
`,
      { mode: 0o700 },
    )
    const timedOut = expect(client.live('bot')).rejects.toThrow('native_response_timeout')
    const submission = client.submit('bot', 'queued message', 'stable-id')
    await timedOut
    await expect(submission).resolves.toMatchObject({
      status: 'queued',
      run_id: JSON.stringify(['bot', 'stable-id']),
    })
    const pid = Number(await readFile(join(home, 'stalled.pid'), 'utf8'))
    expect(() => process.kill(pid, 0)).toThrow(/ESRCH/)
    const replacement = Number(await readFile(join(home, 'replacement.pid'), 'utf8'))
    await client.close()
    expect(() => process.kill(replacement, 0)).toThrow(/ESRCH/)
  } finally {
    await client.close()
    await rm(home, { recursive: true, force: true })
  }
})

it('keeps controls responsive during a stalled mirror and reopens both pipes after timeout', async () => {
  const home = await mkdtemp(join(tmpdir(), 'heard-readers-'))
  const python = join(home, 'fixture-python')
  const client = new HermesNativeClient({ python, home, source: home }, undefined, true)
  try {
    await writeFile(
      python,
      `#!/usr/bin/env python3
import json, os, sys, threading, time
def controls():
    with os.fdopen(3,'r') as src,os.fdopen(4,'w') as out:
        for line in src:
            r=json.loads(line)
            assert r['operation']=='controls'
            print(json.dumps(dict(catalog=dict(pairs=[]),approvals=[],questions=[],session=dict(id=r['session'],canStartFresh=True))),file=out,flush=True)
threading.Thread(target=controls, daemon=True).start()
for line in sys.stdin:
    if json.loads(line)['operation']=='live':
        time.sleep(10)
    print(json.dumps(dict(sessions=[dict(id='bot',title='Bot Chat')])),flush=True)
`,
      { mode: 0o700 },
    )
    let finished = false
    const blocked = expect(
      client.live('bot').finally(() => {
        finished = true
      }),
    ).rejects.toThrow('native_response_timeout')
    await expect(client.controls('bot')).resolves.toMatchObject({ session: { id: 'bot' } })
    expect(finished).toBe(false)
    await blocked
    const [session, snapshot] = await Promise.all([client.botSession(), client.controls('new')])
    expect(session).toBe('bot')
    expect(snapshot.session?.id).toBe('new')
  } finally {
    await client.close()
    await rm(home, { force: true, recursive: true })
  }
})
