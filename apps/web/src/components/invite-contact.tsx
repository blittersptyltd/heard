'use client'

import { useState } from 'react'
import { SecondaryButton } from './auth-form'

type Detail = 'email' | 'tel'
type Picker = {
  select(
    fields: Detail[],
    options: { multiple: false },
  ): Promise<Partial<Record<Detail, string[]>>[]>
}

function contactPicker() {
  return (navigator as Navigator & { contacts?: Picker }).contacts
}

export function InviteContact({ sms, choose }: { sms: boolean; choose: (detail: string) => void }) {
  const available =
    typeof navigator !== 'undefined' && typeof contactPicker()?.select === 'function'
  const [choices, setChoices] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const field = sms ? 'tel' : 'email'
  const detail = sms ? 'mobile number' : 'email address'

  async function pick() {
    setChoices([])
    setError(null)
    setPicking(true)
    try {
      const [contact] = await contactPicker()!.select([field], { multiple: false })
      if (!contact) return
      const values = [...new Set(contact[field]?.map((value) => value.trim()).filter(Boolean))]
      if (!values.length)
        setError(`This contact has no ${detail}. Choose someone else or enter it below.`)
      else if (values.length === 1) choose(values[0]!)
      else setChoices(values)
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError'))
        setError('Could not open contacts. Paste the details below instead.')
    } finally {
      setPicking(false)
    }
  }
  return (
    <div className="space-y-2 text-sm">
      {available ? (
        <>
          <SecondaryButton disabled={picking} onClick={() => void pick()}>
            Choose from contacts
          </SecondaryButton>
          {choices.length > 0 && (
            <fieldset>
              <legend>Which {detail}?</legend>
              {choices.map((value) => (
                <button
                  className="block min-h-11 w-full text-left wrap-anywhere underline"
                  type="button"
                  key={value}
                  onClick={() => {
                    choose(value)
                    setChoices([])
                  }}
                >
                  {value}
                </button>
              ))}
            </fieldset>
          )}
          {error && <p role="alert">{error}</p>}
        </>
      ) : (
        <p>
          Tap the {detail} field and choose AutoFill Contact if available. You can also copy the{' '}
          {detail} from Contacts and paste it here.
        </p>
      )}
    </div>
  )
}
