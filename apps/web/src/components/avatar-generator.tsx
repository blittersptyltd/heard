'use client'

import { useEffect, useRef, useState } from 'react'
import { downloadAttachment, type HeardClient, type UploadInput } from '@heard/core'
import { loadOwnProfile } from '@/lib/client/profile'
import { prepareAvatar } from '@/lib/client/images'
import { prepareVideo } from '@/lib/client/videos'

async function request(heard: HeardClient, path: string, body?: unknown): Promise<Response> {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}`,
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: 'no-store',
  })
  if (!res.ok) {
    const data = res.headers.get('content-type')?.includes('application/json')
      ? await res.json()
      : null
    throw new Error(data?.error ?? 'Could not reach the animation service.')
  }
  return res
}

export function AvatarGenerator({
  heard,
  onChoose,
}: {
  heard: HeardClient
  onChoose: (video: UploadInput) => void
}) {
  const [provider, setProvider] = useState<'fal' | 'google'>('fal')
  const [enabled, setEnabled] = useState(false)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [id, setId] = useState<string | null>(null)
  const [candidate, setCandidate] = useState<UploadInput | null>(null)
  const preview = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const storageKey = `heard-avatar-job:${heard.userId}`
  useEffect(() => {
    let active = true
    async function load() {
      try {
        const res = await request(heard, '/api/avatar-animation')
        const data = await res.json()
        if (active) {
          setEnabled(data.enabled === true)
          setProvider(data.provider === 'google' ? 'google' : 'fal')
          const saved = sessionStorage.getItem(storageKey)
          setId(saved)
          setBusy(!!saved)
        }
      } catch {
        if (active) setEnabled(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard, storageKey])
  useEffect(() => {
    if (!candidate) return
    const src = URL.createObjectURL(candidate.blob)
    if (preview.current) preview.current.src = src
    return () => URL.revokeObjectURL(src)
  }, [candidate])
  useEffect(() => {
    if (!id) return
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const started = Date.now()
    async function poll() {
      try {
        const res = await request(heard, `/api/avatar-animation?id=${encodeURIComponent(id!)}`)
        const state = await res.json()
        if (!active) return
        if (state.status === 'ready') {
          const video = await request(
            heard,
            `/api/avatar-animation?id=${encodeURIComponent(id!)}&download=1`,
          )
          if (!video.headers.get('content-type')?.startsWith('video/'))
            throw new Error('Animation is not ready yet.')
          const input = await prepareVideo(
            new File([await video.blob()], 'avatar.mp4', { type: 'video/mp4' }),
            24 * 1024 * 1024,
          )
          if ((input.duration ?? 0) > 10_000)
            throw new Error('The generated animation is too long.')
          if (!active) return
          setCandidate(input)
          setBusy(false)
          setId(null)
          sessionStorage.removeItem(storageKey)
        } else if (Date.now() - started > 15 * 60_000) {
          setBusy(false)
          setError('The animation is taking longer than usual. Check again shortly.')
        } else
          timer = setTimeout(() => {
            void poll()
          }, 5000)
      } catch (e) {
        if (active) {
          setBusy(false)
          setError(e instanceof Error ? e.message : 'Could not check the animation.')
        }
      }
    }
    void poll()
    return () => {
      active = false
      if (timer) clearTimeout(timer)
    }
  }, [heard, id, storageKey, retry])
  async function generate() {
    if (!consent || busy) return
    setBusy(true)
    setError('')
    try {
      const profile = await loadOwnProfile(heard, { fresh: true })
      if (!profile.avatarUrl) throw new Error('Save a profile photo first.')
      const photo = await downloadAttachment(heard.matrix, {
        url: profile.avatarUrl,
        info: { mimetype: 'image/jpeg', size: 0 },
      })
      const prepared = await prepareAvatar(photo)
      const bytes = new Uint8Array(await prepared.blob.arrayBuffer())
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      const res = await request(heard, '/api/avatar-animation', {
        consent: true,
        provider,
        image: `data:${prepared.mimetype};base64,${btoa(binary)}`,
      })
      const data = await res.json()
      if (typeof data.id !== 'string') throw new Error('Could not start animation.')
      sessionStorage.setItem(storageKey, data.id)
      setId(data.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not animate the photo.')
      setBusy(false)
    }
  }
  return (
    <section className="space-y-3 border-t border-gray-200 pt-4 dark:border-gray-700">
      <h3 className="text-sm font-medium">Animate my avatar</h3>
      <p className="text-xs text-gray-500">
        Make a short, silent animation from your saved profile photo. Your original photo stays
        available.
      </p>
      {provider === 'google' && enabled && (
        <p className="text-sm text-gray-500">
          Google stores the generation while it runs. Retention follows your AI Studio project
          settings.
        </p>
      )}
      {!enabled ? (
        <p className="text-sm text-gray-500">AI animation is not enabled yet.</p>
      ) : (
        <>
          {!id && !candidate && (
            <>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  disabled={busy}
                />
                I agree to send my saved photo to {provider === 'google' ? 'Google' : 'fal'} for AI
                animation. I have permission to use this photo.
              </label>
              <button
                type="button"
                disabled={!consent || busy}
                className="rounded-full border px-4 py-2 text-sm disabled:opacity-50"
                onClick={() => void generate()}
              >
                {busy ? 'Starting…' : 'Generate animation'}
              </button>
            </>
          )}
          {busy && id && (
            <p role="status" className="text-sm">
              Creating your animation. This can take a few minutes.
            </p>
          )}
          {candidate && (
            <>
              <video
                ref={preview}
                controls
                muted
                playsInline
                loop
                className="h-40 w-40 rounded-full object-cover"
                aria-label="Preview animated avatar"
              />
              <div className="flex gap-4">
                <button
                  type="button"
                  className="text-sm underline"
                  onClick={() => {
                    onChoose(candidate)
                    setCandidate(null)
                  }}
                >
                  Use animation
                </button>
                <button
                  type="button"
                  className="text-sm underline"
                  onClick={() => setCandidate(null)}
                >
                  Discard
                </button>
              </div>
              <p className="text-xs text-gray-500">Choose Use animation, then Save introduction.</p>
            </>
          )}
          {id && !busy && (
            <div className="flex gap-4">
              <button
                type="button"
                className="text-sm underline"
                onClick={() => {
                  setBusy(true)
                  setError('')
                  setRetry(retry + 1)
                }}
              >
                Check again
              </button>
              <button
                type="button"
                className="text-sm underline"
                onClick={() => {
                  setId(null)
                  sessionStorage.removeItem(storageKey)
                }}
              >
                Dismiss request
              </button>
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  )
}

export function AvatarAnimationSettings({ heard }: { heard: HeardClient }) {
  const [config, setConfig] = useState<{
    configured: boolean
    provider: 'fal' | 'google'
    enabled: boolean
    perUserDaily: number
    globalDaily: number
  } | null>(null)
  const [savedProvider, setSavedProvider] = useState<'fal' | 'google' | null>(null)
  const [key, setKey] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    async function load() {
      try {
        const res = await request(heard, '/api/operator/avatar-animation')
        const data = await res.json()
        if (active) {
          setConfig(data)
          setSavedProvider(data.configured ? data.provider : null)
        }
      } catch {
        if (active)
          setMessage('Animation settings are unavailable. The service migration may be pending.')
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard])
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!config) return
    setBusy(true)
    setMessage('')
    try {
      await request(heard, '/api/operator/avatar-animation', {
        apiKey: key.trim(),
        provider: config.provider,
        enabled: config.enabled,
        perUserDaily: config.perUserDaily,
        globalDaily: config.globalDaily,
      })
      setKey('')
      setSavedProvider(config.provider)
      setConfig({ ...config, configured: true })
      setMessage('Animation settings saved.')
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save settings.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="mt-6 rounded-2xl border border-gray-200 p-5 dark:border-gray-700">
      <h2 className="text-lg font-semibold">AI avatar animation</h2>
      <p className="mt-2 text-sm text-gray-500">
        Short portrait clips using Google Gemini Omni Flash or fal Kling. Provider charges apply to
        each generation. Limits cover a rolling 24 hours, including failed attempts.
      </p>
      {config && (
        <form onSubmit={save} className="mt-4 space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            <label className="block text-sm">
              Animation provider
              <select
                className="mt-1 block w-full rounded-lg border p-3"
                value={config.provider}
                onChange={(e) => {
                  setConfig({ ...config, provider: e.target.value as 'fal' | 'google' })
                  setKey('')
                }}
              >
                <option value="google">Google AI Studio · Gemini Omni Flash</option>
                <option value="fal">fal · Kling</option>
              </select>
            </label>
            {config.provider === 'google' && (
              <p className="text-sm text-gray-500">
                Use your Blitters AI Studio key with paid API access. Google bills generation
                separately. A new key is required when changing provider.
              </p>
            )}
            <label className="block text-sm">
              {config.provider === 'google' ? 'Google AI Studio API key' : 'fal API key'}
              <input
                type="password"
                autoComplete="new-password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={
                  config.configured && config.provider === savedProvider
                    ? 'Leave blank to keep the saved key'
                    : 'Enter API key'
                }
                required={!config.configured || config.provider !== savedProvider}
                className="mt-1 block w-full rounded-lg border p-3"
              />
            </label>
            <label className="block text-sm">
              Generations per person per day
              <input
                type="number"
                min={1}
                max={10}
                value={config.perUserDaily}
                onChange={(e) => setConfig({ ...config, perUserDaily: Number(e.target.value) })}
                className="ml-3 w-20 rounded border p-2"
              />
            </label>
            <label className="block text-sm">
              Total generations per day
              <input
                type="number"
                min={1}
                max={100}
                value={config.globalDaily}
                onChange={(e) => setConfig({ ...config, globalDaily: Number(e.target.value) })}
                className="ml-3 w-20 rounded border p-2"
              />
            </label>
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
              />
              Enable AI avatar animation
            </label>
            <button className="rounded-lg bg-gray-900 px-4 py-2 text-sm text-white dark:bg-white dark:text-gray-900">
              {busy ? 'Saving…' : 'Save animation settings'}
            </button>
          </fieldset>
        </form>
      )}
      {message && (
        <p role="status" className="mt-3 text-sm">
          {message}
        </p>
      )}
    </section>
  )
}
