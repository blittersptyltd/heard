'use client'

import { useState } from 'react'
import { serverCountries, serverCountry, setupMobile } from '@/lib/setup-country'

const control =
  'mt-1 h-12 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100'
const label = 'block text-sm font-medium text-gray-700 dark:text-gray-200'
const hint = 'mt-1 text-xs text-gray-600 dark:text-gray-400'

export function ServerCountryField({
  country,
  onChange,
}: {
  country: string
  onChange: (country: string) => void
}) {
  return (
    <div>
      <label className={label} htmlFor="server-country">
        Server country
      </label>
      <select
        id="server-country"
        required
        value={country}
        className={control}
        aria-describedby="server-country-hint"
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="" disabled>
          Select a country
        </option>
        {serverCountries.map(({ code, label }) => (
          <option key={code} value={code}>
            {label}
          </option>
        ))}
      </select>
      <p className={hint} id="server-country-hint">
        Choose the country where this server is hosted.
      </p>
    </div>
  )
}

export function OwnerMobileField({
  country,
  value,
  onChange,
  invalid,
}: {
  country: string
  value: string
  onChange: (mobile: string) => void
  invalid: boolean
}) {
  const [editing, setEditing] = useState(false)
  const location = serverCountry(country)
  const parsed = setupMobile(value, country)
  const showError = invalid || (!editing && parsed === null)
  return (
    <div>
      <label className={label} htmlFor="mobile">
        Mobile (optional)
      </label>
      <input
        id="mobile"
        type="tel"
        autoComplete="tel"
        name="mobile"
        maxLength={64}
        dir="ltr"
        className={control}
        value={!editing && parsed ? parsed.display : value}
        onChange={(event) => {
          setEditing(true)
          onChange(event.target.value)
        }}
        onBlur={() => setEditing(false)}
        aria-invalid={showError}
        aria-describedby="mobile-help mobile-status"
      />
      <p className={hint} id="mobile-help">
        Local numbers use {location?.label} ({location?.dial}). For another country, include + and
        the calling code. No SMS will be sent.
      </p>
      <div id="mobile-status" aria-live="polite">
        {showError ? (
          <p className="mt-1 text-sm text-red-700 dark:text-red-400">
            Check the mobile number and country code.
          </p>
        ) : editing && parsed ? (
          <p className="mt-1 text-sm">Will save as {parsed.display}</p>
        ) : null}
      </div>
    </div>
  )
}
