import { NextRequest } from 'next/server'
import { expect, it, vi } from 'vitest'
import { proxy } from '../proxy'
import { latest } from './agent-sdk-release'

it('serves the separate SDK release manifest and refuses unexpected archive bytes', async () => {
  const request = (path: string) => new NextRequest('https://heard.test/downloads/' + path)
  expect((await (await proxy(request('latest.json'))).json()).sha256).toBe(latest.sha256)
  const get = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response('wrong bytes'))
  try {
    for (const name of [
      'heard-agent-sdk.tgz',
      'heard-agent-sdk-0.3.71.tgz',
      'heard-agent-sdk-0.3.72.tgz',
      'heard-agent-sdk-0.3.73.tgz',
      'heard-agent-sdk-0.3.74.tgz',
      'heard-agent-sdk-0.3.75.tgz',
      'heard-agent-sdk-0.3.76.tgz',
    ]) {
      expect((await proxy(request(name))).status).toBe(503)
    }
    expect(get).toHaveBeenCalledTimes(7)
    expect(
      (await proxy(request('heard-agent-sdk-0.3.70.tgz'))).headers.get('x-middleware-next'),
    ).toBe('1')
  } finally {
    get.mockRestore()
  }
})
