import {
  getCountries,
  getCountryCallingCode,
  isSupportedCountry,
  parsePhoneNumberFromString,
} from 'libphonenumber-js/min'

const names = new Intl.DisplayNames(['en'], { type: 'region' })
export const serverCountries = getCountries()
  .map((code) => ({
    code,
    label: names.of(code) ?? code,
    dial: '+' + getCountryCallingCode(code),
  }))
  .sort((a, b) => a.label.localeCompare(b.label, 'en'))

export function serverCountry(code: string) {
  return serverCountries.find((country) => country.code === code)
}

// Keep server location independent of an owner's explicitly international number.
// An empty string means no contact number. A null result is invalid input.
export function setupMobile(input: string, country: string) {
  if (!isSupportedCountry(country) || input.length > 64) return null
  const clean = input
    .normalize('NFKC')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .trim()
  if (!clean) return ''
  if (!/^\+?[\d\s().\-\u2010-\u2015]+$/.test(clean)) return null
  const phone = parsePhoneNumberFromString(clean.replace(/[\s().\-\u2010-\u2015]/g, ''), {
    defaultCountry: country,
    extract: false,
  })
  if (!phone?.isValid() || phone.number.length > 16) return null
  return { number: phone.number, display: phone.formatInternational() }
}
