import type sdk from 'matrix-bot-sdk'
import type { OlmMachine } from '@matrix-org/matrix-sdk-crypto-nodejs'

// matrix-bot-sdk 0.8 owns the OlmMachine but exposes no public disposal method.
type CryptoOwner = { readonly engine?: { readonly machine: Pick<OlmMachine, 'close'> } }
const clients = new Set<WeakRef<CryptoOwner>>()

function closeMachines() {
  for (const ref of clients) ref.deref()?.engine?.machine.close()
  clients.clear()
}

export function closeMatrixCryptoOnExit(client: InstanceType<typeof sdk.MatrixClient>): void {
  if (!client.crypto) return
  if (clients.size === 0) process.once('exit', closeMachines)
  for (const ref of clients) if (!ref.deref()) clients.delete(ref)
  // Read the engine at exit so partially started clients are covered. At that point
  // JS sync and retry callbacks can no longer resume, and N-API still has a runtime.
  clients.add(new WeakRef(client.crypto as unknown as CryptoOwner))
}
