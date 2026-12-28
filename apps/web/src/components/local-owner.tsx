'use client'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import Image from 'next/image'
import { OwnerMobileField, ServerCountryField } from './owner-location'
import { serverCountry, setupMobile } from '@/lib/setup-country'
import { ServerLogoField } from './server-logo-field'
import { AuthShell, Field, FormError, PrimaryButton, SecondaryButton } from './auth-form'

class LoginRestart extends Error {}

async function post(data: Record<string, unknown>) {
  const response = await fetch('/api/operator/local', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  const result = await response.json()
  if (!response.ok && result.restart) throw new LoginRestart(result.error)
  if (!response.ok) throw Error(result.error || 'This request could not be completed.')
  return result
}

type LoginStep = 'password' | 'authenticator' | 'recovery'

export function OwnerLoginForm({
  step,
  busy,
  error,
  login,
  onSubmit,
  onSwitch,
  onBack,
}: {
  step: LoginStep
  busy: boolean
  error: string
  login: string
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onSwitch: () => void
  onBack: () => void
}) {
  const password = step === 'password'
  const recovery = step === 'recovery'
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (!password) form.current?.querySelector('input')?.focus()
  }, [step, password])
  return (
    <AuthShell
      brand="heard admin"
      title={
        password
          ? 'Server administration'
          : recovery
            ? 'Use a recovery code'
            : 'Verify your sign-in'
      }
      intro={
        password
          ? 'Step 1 of 2 · Use the owner account you created during server setup. Your member account is separate.'
          : 'Step 2 of 2 · Password verified. You have five minutes to finish signing in.'
      }
    >
      <form
        key={step}
        ref={form}
        method="post"
        className="mt-6 space-y-4"
        onSubmit={onSubmit}
        aria-busy={busy}
      >
        {password ? (
          <>
            <Field
              id="login"
              label="Owner email or username"
              defaultValue={login}
              autoComplete="username"
            />
            <Field id="password" label="Password" type="password" autoComplete="current-password" />
          </>
        ) : (
          <Field
            id="code"
            label={recovery ? 'Recovery code' : 'Authenticator code'}
            autoComplete={recovery ? 'off' : 'one-time-code'}
            inputMode={recovery ? 'text' : 'numeric'}
            hint={
              recovery
                ? 'Enter an unused 24-character code saved during setup. Each code works once.'
                : 'Enter the current six digits from Heard Admin in your authenticator app.'
            }
          />
        )}
        <FormError message={error} />
        <PrimaryButton disabled={busy}>
          {busy ? 'Checking…' : password ? 'Continue' : 'Verify and sign in'}
        </PrimaryButton>
        {!password && (
          <>
            <SecondaryButton disabled={busy} onClick={onSwitch}>
              {recovery ? 'Use authenticator app' : 'Use a recovery code'}
            </SecondaryButton>
            <button
              className="min-h-11 w-full text-sm underline"
              type="button"
              disabled={busy}
              onClick={onBack}
            >
              Back to sign-in
            </button>
          </>
        )}
      </form>
    </AuthShell>
  )
}

export function OwnerLogin() {
  const [login, setLogin] = useState('')
  const [challenge, setChallenge] = useState('')
  const [recovery, setRecovery] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function restart() {
    setChallenge('')
    setRecovery(false)
    setError('')
  }
  async function back() {
    if (busy) return
    setBusy(true)
    try {
      await post({ action: 'cancel-login' })
      restart()
    } catch {
      setError('Could not go back. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    // Read the native values at submit time, including password manager autofill.
    const form = e.currentTarget
    const data = new FormData(form)
    function invalid(field: string, message: string) {
      setError(message)
      const input = form.elements.namedItem(field)
      if (input instanceof HTMLInputElement) {
        input.focus()
        input.select()
      }
    }
    setError('')
    setBusy(true)
    try {
      if (!challenge) {
        const name = String(data.get('login') ?? '').trim()
        const password = String(data.get('password') ?? '')
        if (!name || name.length > 254)
          return invalid('login', 'Enter your server owner email or username.')
        if (!password) return invalid('password', 'Enter your server owner password.')
        if (password.length < 14 || password.length > 256)
          return invalid('password', 'Your server owner password must be 14 to 256 characters.')
        const result = await post({ action: 'password', login: name, password })
        if (!result.challenge) throw Error('Could not start verification. Please try again.')
        setLogin(name)
        setChallenge(result.challenge)
        return
      }
      const code = String(data.get('code') ?? '')
        .replace(/\s/g, '')
        .toLowerCase()
      if (recovery && !/^[0-9a-f]{24}$/.test(code))
        return invalid('code', 'Enter a 24-character recovery code.')
      if (!recovery && !/^\d{6}$/.test(code))
        return invalid('code', 'Enter the six digits from your authenticator app.')
      await post({ action: 'confirm', challenge, code })
      window.location.replace('/server-admin')
    } catch (e) {
      const message =
        e instanceof Error && !(e instanceof TypeError || e instanceof SyntaxError)
          ? e.message
          : 'Could not reach the server. Check your connection and try again.'
      if (challenge && e instanceof LoginRestart) {
        restart()
        setError(message)
      } else if (challenge) invalid('code', message)
      else setError(message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <OwnerLoginForm
      step={!challenge ? 'password' : recovery ? 'recovery' : 'authenticator'}
      login={login}
      busy={busy}
      error={error}
      onSubmit={submit}
      onBack={back}
      onSwitch={() => {
        setRecovery(!recovery)
        setError('')
      }}
    />
  )
}

const steps = [
  'Name your server',
  'Create your owner account',
  'Protect your account',
  'Email and SMS',
  'Your community',
  'Launch your server',
]
const linkHelp =
  'Open the private link from your installer. Run ./heard setup-link in a private terminal to get a new one.'

export function OwnerSetup({ domain, local }: { domain: string; local: boolean }) {
  const [step, setStep] = useState(-1),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [site, setSite] = useState(''),
    [description, setDescription] = useState(''),
    [logo, setLogo] = useState('')
  const [name, setName] = useState(''),
    [username, setUsername] = useState(''),
    [email, setEmail] = useState(''),
    [reserved, setReserved] = useState(false)
  const [country, setCountry] = useState('')
  const [mobileInvalid, setMobileInvalid] = useState(false)
  const [mobile, setMobile] = useState(''),
    [password, setPassword] = useState(''),
    [repeat, setRepeat] = useState('')
  const [qr, setQr] = useState(''),
    [secret, setSecret] = useState(''),
    [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[]>([]),
    [saved, setSaved] = useState(false)
  const [delivery, setDelivery] = useState(false),
    [requests, setRequests] = useState(true)
  const started = useRef(false)
  const heading = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (started.current) return
    started.current = true
    const token = window.location.hash.slice(1)
    window.history.replaceState(null, '', window.location.pathname)
    if (!/^[a-f0-9]{64}$/.test(token)) {
      queueMicrotask(() => setError(linkHelp))
      return
    }
    void post({ action: 'start', token })
      .then((info) => {
        setName(info.name ?? '')
        setEmail(info.email ?? '')
        setReserved(!!info.email)
        setQr(info.qr)
        setSecret(info.secret)
        const label = domain.split('.')[0]!
        setSite(local ? '' : label.charAt(0).toUpperCase() + label.slice(1))
        setStep(0)
      })
      .catch(() => setError(linkHelp))
  }, [domain, local])
  useEffect(() => {
    heading.current?.focus()
  }, [step, codes])
  async function next(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (step === 0 && (!site.trim() || site.length > 80 || description.length > 280))
        throw Error('Use a name of up to 80 characters and a description of up to 280.')
      if (step === 0 && !serverCountry(country))
        throw Error('Choose the country where this server is hosted.')
      const phone = setupMobile(mobile, country)
      if (step === 1) {
        if (
          !name.trim() ||
          name.length > 100 ||
          !email ||
          email.length > 254 ||
          !/^\S+@\S+\.\S+$/.test(email)
        )
          throw Error('Enter your full name and email address.')
        if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username))
          throw Error(
            'Use 3–40 lowercase letters, digits, dots, underscores or hyphens. Start with a letter or digit.',
          )
        if (phone === null) {
          setMobileInvalid(true)
          document.getElementById('mobile')?.focus()
          return
        }
        if (password.length < 14 || password.length > 256 || password !== repeat)
          throw Error('Use 14–256 characters and enter the same password twice.')
      }
      if (step === 2) {
        if (!codes.length) {
          const data = await post({ action: 'verify', code })
          setCodes(data.codes)
          setCode('')
          return
        }
        if (!saved) throw Error('Save your recovery codes first.')
      }
      if (step === 5) {
        if (phone === null) throw Error('Go back and check the mobile number.')
        await post({
          action: 'launch',
          name,
          username,
          email,
          mobile: phone ? phone.number : '',
          password,
          site: { name: site, country, description, logo, requests },
        })
        window.location.replace('/server-admin' + (delivery ? '#delivery' : ''))
        return
      }
      setStep(step + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Try again.')
    } finally {
      setBusy(false)
    }
  }
  if (step === -1)
    return (
      <AuthShell
        brand="heard admin"
        title="Server setup"
        intro={error || 'Checking your private link…'}
      >
        {null}
      </AuthShell>
    )
  return (
    <AuthShell brand="heard admin" title={steps[step]!}>
      <p tabIndex={-1} ref={heading} className="mt-1 text-sm text-gray-600 dark:text-gray-300">
        Step {step + 1} of 6 · {domain}
      </p>
      <progress
        className="my-4 block h-1.5 w-full accent-[#8d6946] dark:accent-[#ddd0c0]"
        value={step + 1}
        max={6}
        aria-label="Setup progress"
      />
      <form key={step} method="post" onSubmit={next} className="space-y-4 break-words">
        {step === 0 && (
          <>
            <Field id="site" label="Server name" value={site} onChange={setSite} />
            <ServerCountryField
              country={country}
              onChange={(value) => {
                setCountry(value)
                setMobileInvalid(false)
              }}
            />
            <div>
              <label
                htmlFor="description"
                className="block text-sm font-medium text-gray-700 dark:text-gray-200"
              >
                Description (optional)
              </label>
              <textarea
                id="description"
                aria-describedby="description-hint"
                rows={3}
                maxLength={280}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className="mt-1 block w-full resize-y rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
              />
              <p id="description-hint" className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                Shown on your welcome page.
              </p>
            </div>
            <ServerLogoField logo={logo} onChange={setLogo} onBusy={setBusy} />
          </>
        )}
        {step === 1 && (
          <>
            <p className="text-sm">This login manages the server. A member profile is separate.</p>
            <Field
              id="name"
              label="Full name"
              value={name}
              onChange={setName}
              autoComplete="name"
            />
            <Field
              id="username"
              label="Admin username"
              value={username}
              onChange={setUsername}
              autoComplete="username"
            />
            <Field
              id="email"
              type="email"
              label="Email"
              disabled={reserved}
              value={email}
              onChange={setEmail}
              autoComplete="email"
            />
            <OwnerMobileField
              country={country}
              value={mobile}
              invalid={mobileInvalid}
              onChange={(value) => {
                setMobile(value)
                setMobileInvalid(false)
              }}
            />
            <Field
              id="password"
              label="Password"
              hint="Use at least 14 characters."
              type="password"
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
            />
            <Field
              id="repeat"
              label="Confirm password"
              type="password"
              value={repeat}
              onChange={setRepeat}
              autoComplete="new-password"
            />
          </>
        )}
        {step === 2 &&
          (!codes.length ? (
            <>
              <p>Scan with your authenticator app, then enter the six-digit code.</p>
              <Image
                unoptimized
                className="mx-auto rounded-lg"
                src={qr}
                width={208}
                height={208}
                alt="Authenticator setup QR code"
              />
              <details>
                <summary className="min-h-11 cursor-pointer">Enter a key manually</summary>
                <code className="break-all">{secret}</code>
              </details>
              <Field
                id="code"
                label="Authenticator code"
                value={code}
                onChange={setCode}
                autoComplete="one-time-code"
              />
            </>
          ) : (
            <>
              <p>
                Save these single-use recovery codes in a password manager. Each replaces your
                authenticator code once. You still need your password.
              </p>
              <pre className="rounded-xl border p-3 text-center text-sm">{codes.join('\n')}</pre>
              <label className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  checked={saved}
                  onChange={(e) => setSaved(e.target.checked)}
                />
                I saved my recovery codes
              </label>
            </>
          ))}
        {step === 3 && (
          <>
            <p>
              Email and SMS are optional. After launch, choose your own providers in Heard Admin to
              send invitations and security codes.
            </p>
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                checked={delivery}
                onChange={(e) => setDelivery(e.target.checked)}
              />
              Open delivery settings after launch
            </label>
          </>
        )}
        {step === 4 && (
          <>
            <p>
              Membership is invitation only. Review requests and moderation reports in Heard Admin.
            </p>
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                checked={requests}
                onChange={(e) => setRequests(e.target.checked)}
              />
              Allow visitors to request an invitation
            </label>
            <p className="text-sm">
              {local
                ? 'Local servers stay on this computer. Federation is off.'
                : 'Public posts can reach the Fediverse through ActivityPub. Matrix server federation stays off.'}
            </p>
          </>
        )}
        {step === 5 && (
          <>
            <div>
              <p className="text-lg font-semibold">{site}</p>
              <p>Server country · {serverCountry(country)?.label}</p>
            </div>
            <p>
              {name} · @{username}
              <br />
              {email}
            </p>
            <p>
              Two-factor sign-in enabled ·{' '}
              {requests ? 'Invitation requests open' : 'Direct invitations only'}
            </p>
            <p>Launching permanently closes setup. Return to /server-admin to sign in.</p>
          </>
        )}
        <FormError message={error} />
        <PrimaryButton disabled={busy || (step === 2 && !!codes.length && !saved)}>
          {busy
            ? 'Please wait…'
            : step === 5
              ? 'Launch server'
              : step === 2 && !codes.length
                ? 'Verify code'
                : step === 3 && !delivery
                  ? 'Skip for now'
                  : 'Continue'}
        </PrimaryButton>
        {step > 0 && (
          <SecondaryButton
            disabled={busy}
            onClick={() => {
              setError('')
              setStep(step - 1)
            }}
          >
            Back
          </SecondaryButton>
        )}
      </form>
    </AuthShell>
  )
}
