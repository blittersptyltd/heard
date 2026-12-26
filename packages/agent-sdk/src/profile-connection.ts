import type { HeardAgent } from './agent.js'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { refreshCharacter } from './liven-context.js'
import { PersonaActions } from './persona.js'

export interface ProfileWorker {
  tick(): Promise<void>
  requestRecovery(roomId: string, event: unknown): void
}

export type ProfileWorkerFactory = (
  agent: HeardAgent,
  owner: string,
  authorised: () => Promise<boolean>,
  appUrl: string,
  actions: typeof PersonaActions,
) => ProfileWorker

/** Account discovery continues to work on servers without a profile provider. */
export class ProfileConnection implements ProfileWorker {
  private nextRegistration = 0
  private nextCharacterRefresh = 0
  private provider?: ProfileWorker
  private attemptedLoad = false

  constructor(
    private agent: HeardAgent,
    private owner: string,
    private authorised: () => Promise<boolean>,
    private appUrl: string,
    private roomId?: string,
    private onLinked?: (character: string) => Promise<void>,
  ) {}

  private async loadProvider() {
    const entry = process.env['HEARD_PROFILE_PLUGIN']
    if (this.attemptedLoad || !entry) return
    this.attemptedLoad = true
    try {
      if (!isAbsolute(entry)) throw new Error('Expected a local absolute path')
      const module = await import(pathToFileURL(entry).href)
      if (module.apiVersion !== 1 || typeof module.createProfileWorker !== 'function')
        throw new Error('Unsupported profile plugin')
      const create: ProfileWorkerFactory = module.createProfileWorker
      this.provider = create(this.agent, this.owner, this.authorised, this.appUrl, PersonaActions)
    } catch {
      console.error(
        'Could not load HEARD_PROFILE_PLUGIN. Check the local module and restart the connector.',
      )
    }
  }

  requestRecovery(roomId: string, event: unknown) {
    this.provider?.requestRecovery(roomId, event)
  }

  async tick() {
    if (Date.now() >= this.nextRegistration) {
      this.nextRegistration = Date.now() + 5000
      if (!(await this.authorised())) return
      const route = this.roomId ? 'connection' : 'social-connection'
      const response = await fetch(`${this.appUrl}/api/agents/bindings/${route}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.agent.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(this.roomId ? { roomId: this.roomId } : { ownerUserId: this.owner }),
        redirect: 'error',
        signal: AbortSignal.timeout(45000),
      })
      if (!response.ok) throw new Error('Could not register agent binding')
      this.nextRegistration = Date.now() + 30000
    }
    if (Date.now() >= this.nextCharacterRefresh && (await this.authorised())) {
      this.nextCharacterRefresh = Date.now() + 60_000
      const character = await refreshCharacter(this.agent, this.appUrl).catch(() => {
        console.error('Liven refresh unavailable. The connector will retry.')
      })
      if (character) await this.onLinked?.(character)
    }
    await this.loadProvider()
    await this.provider?.tick()
  }
}
