import type { MatrixClient } from 'matrix-js-sdk'

export const PUSH_APP_ID = 'au.heard.web'

export interface PushTarget {
  /** Opaque key the heard service maps to a Web Push subscription. */
  pushkey: string
  /** The heard service's gateway URL the homeserver posts to. */
  gatewayUrl: string
  deviceName: string
}

/**
 * Registers this device for push with the homeserver. Format event_id_only means
 * the homeserver sends the heard service just room and event ids, never content.
 */
export async function enablePush(client: MatrixClient, target: PushTarget): Promise<void> {
  await client.setPusher({
    kind: 'http',
    app_id: PUSH_APP_ID,
    pushkey: target.pushkey,
    app_display_name: 'heard',
    device_display_name: target.deviceName,
    lang: 'en',
    data: { url: target.gatewayUrl, format: 'event_id_only' },
    append: false,
  })
}

export async function disablePush(client: MatrixClient, pushkey: string): Promise<void> {
  await client.removePusher(pushkey, PUSH_APP_ID)
}

/** Pushkeys registered for heard on this account. */
export async function pushKeys(client: MatrixClient): Promise<string[]> {
  const { pushers } = await client.getPushers()
  return pushers.filter((p) => p.app_id === PUSH_APP_ID).map((p) => p.pushkey)
}
