export const PROFILE_ISSUER = 'https://heardme.app'
export const PROFILE_CALLBACK = 'https://livenme.app/heard/callback'
export const PROFILE_SCOPE = 'profile:propose'
export const PROFILE_RESOURCE = PROFILE_ISSUER + '/api/v1/profile-proposals'
const clientParams = {
  client_id: 'liven',
  redirect_uri: PROFILE_CALLBACK,
  resource: PROFILE_RESOURCE,
}
export function exactParams(
  params: URLSearchParams,
  fixed: Record<string, string>,
  dynamic: Record<string, RegExp>,
) {
  const keys = [...Object.keys(fixed), ...Object.keys(dynamic)]
  return (
    params.size === keys.length &&
    keys.every((key) => {
      const values = params.getAll(key)
      return (
        values.length === 1 &&
        (key in fixed ? values[0] === fixed[key] : dynamic[key].test(values[0]!))
      )
    })
  )
}
export function validAuthorization(params: URLSearchParams) {
  return exactParams(
    params,
    { ...clientParams, scope: PROFILE_SCOPE, response_type: 'code', code_challenge_method: 'S256' },
    {
      state: /^[A-Za-z0-9_-]{22,128}$/,
      code_challenge: /^[A-Za-z0-9_-]{43}$/,
    },
  )
}
export function validExchange(params: URLSearchParams) {
  return exactParams(
    params,
    { ...clientParams, grant_type: 'authorization_code' },
    { code: /^[A-Za-z0-9_-]{43}$/, code_verifier: /^[A-Za-z0-9._~-]{43,128}$/ },
  )
}
export function profileCallback(
  state: string,
  result: { code: string } | { error: 'access_denied' },
) {
  const url = new URL(PROFILE_CALLBACK)
  url.search = new URLSearchParams({ state, iss: PROFILE_ISSUER, ...result }).toString()
  return url.href
}
export interface ProfileProposal {
  displayName: string
  bio?: string
  image?: string
}
