import 'server-only'
import { serverEnv } from './env'
/** Server-only credential for the private upstream path through the auth gateway. */
export function matrixServerHeaders(headers?: HeadersInit): Headers {
  const result = new Headers(headers)
  const key = serverEnv().AUTH_GATEWAY_KEY
  if (key) result.set('x-heard-gateway-key', key)
  return result
}
export async function matrixServerFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${serverEnv().HOMESERVER_URL}${path}`, {
    ...init,
    headers: matrixServerHeaders(init.headers),
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  })
}

export const matrixPrivilegedFetch: typeof fetch = async (input, init) => {
  const url = new URL(
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
  )
  if (url.origin !== new URL(serverEnv().HOMESERVER_URL).origin)
    throw new Error('unexpected_matrix_origin')
  return fetch(input, {
    ...init,
    headers: matrixServerHeaders(init?.headers),
    redirect: 'error',
    cache: 'no-store',
  })
}
