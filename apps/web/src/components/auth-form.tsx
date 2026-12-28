'use client'

import { HeardMark } from '@/components/heard-mark'

/** Shared mobile-first form primitives for the auth screens. */

export function AuthShell({
  title,
  brand = 'heard',
  hideTitle = false,
  intro,
  leading,
  children,
}: {
  title: string
  brand?: 'heard' | 'heard admin'
  /** Keep the page heading accessible when the primary action already labels the form. */
  hideTitle?: boolean
  intro?: string
  /** Optional control above the mark, such as Back on an edit screen. */
  leading?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-6 lg:p-8">
      {leading ? <div className="mb-6">{leading}</div> : null}
      <div className="mb-8 flex items-center justify-center gap-3 self-center">
        <HeardMark size={64} brand={brand} />
        <span aria-hidden="true" className="text-4xl font-semibold tracking-tight">
          {brand}
        </span>
      </div>
      <h1 className={hideTitle ? 'sr-only' : 'text-lg font-semibold'}>{title}</h1>
      {intro ? <p className="mt-2 text-gray-600 dark:text-gray-300">{intro}</p> : null}
      {children}
    </main>
  )
}

export function Field({
  label,
  id,
  value,
  defaultValue,
  inputMode,
  onChange,
  type = 'text',
  autoComplete,
  hint,
  disabled,
}: {
  label: string
  id: string
  inputMode?: 'text' | 'numeric'
  type?: string
  autoComplete?: string
  disabled?: boolean
  hint?: string
} & (
  | { value: string; onChange: (value: string) => void; defaultValue?: never }
  | { value?: never; onChange?: never; defaultValue?: string }
)) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 dark:text-gray-200">
        {label}
      </label>
      <input
        id={id}
        name={id}
        disabled={disabled}
        aria-describedby={hint ? id + '-hint' : undefined}
        type={type}
        value={value}
        defaultValue={defaultValue}
        inputMode={inputMode}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className="mt-1 h-12 w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
      />
      {hint ? (
        <p id={id + '-hint'} className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" data-testid="form-error" className="text-sm text-red-600 dark:text-red-400">
      {message}
    </p>
  )
}

export function PrimaryButton({
  children,
  disabled,
  type = 'submit',
  onClick,
}: {
  children: React.ReactNode
  disabled?: boolean
  type?: 'submit' | 'button'
  onClick?: () => void
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className="settings-primary heard-glass-action h-12 w-full text-base font-medium disabled:opacity-60"
    >
      {children}
    </button>
  )
}

export function SecondaryButton({
  children,
  onClick,
  type = 'button',
  disabled,
  testId,
}: {
  children: React.ReactNode
  onClick?: () => void
  type?: 'submit' | 'button'
  disabled?: boolean
  testId?: string
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className="settings-secondary h-12 w-full rounded-lg border border-gray-300 text-base disabled:opacity-60 dark:border-gray-700"
    >
      {children}
    </button>
  )
}
