import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { LocalStore } from './local-store.js'

export const ACTION_CEILINGS = {
  dm: 100,
  post: 10,
  comment: 100,
  reaction: 200,
  upload: 20,
} as const
export type AgentAction = keyof typeof ACTION_CEILINGS
export const actionLimitsSchema = z.object({
  dm: z.number().int().min(0).max(100),
  post: z.number().int().min(0).max(10),
  comment: z.number().int().min(0).max(100),
  reaction: z.number().int().min(0).max(200),
  upload: z.number().int().min(0).max(20),
})
const DAY = 86_400_000

/** Cooperative semantic quotas: the homeserver cannot classify encrypted inner event types. */
export class ActionLimits {
  constructor(
    private store: LocalStore,
    private now = Date.now,
  ) {
    store.db.exec(
      'CREATE TABLE IF NOT EXISTS action_usage (id TEXT PRIMARY KEY, kind TEXT NOT NULL, ts INTEGER NOT NULL)',
    )
  }

  configure(input: unknown) {
    const limits = actionLimitsSchema.parse(input)
    this.store.set('action_limits', limits)
    return limits
  }

  status() {
    const limits = actionLimitsSchema.parse(this.store.get('action_limits') ?? ACTION_CEILINGS)
    return Object.fromEntries(
      Object.keys(ACTION_CEILINGS).map((key) => {
        const kind = key as AgentAction
        const row = this.store.db
          .prepare(
            'SELECT COUNT(*) AS used, MIN(ts) AS first FROM action_usage WHERE kind=? AND ts>?',
          )
          .get(kind, this.now() - DAY)
        return [
          kind,
          {
            limit: limits[kind],
            remaining: Math.max(0, limits[kind] - Number(row?.used ?? 0)),
            resetAt: row?.first == null ? null : Number(row.first) + DAY,
          },
        ]
      }),
    )
  }

  consume(kind: AgentAction, id: string = randomUUID()) {
    this.store.transaction(() => {
      if (this.store.db.prepare('SELECT 1 FROM action_usage WHERE id=?').get(id)) return
      const allowance = this.status()[kind]!
      const burst = this.store.db
        .prepare('SELECT COUNT(*) AS used, MIN(ts) AS first FROM action_usage WHERE ts>?')
        .get(this.now() - 60_000)
      if (!allowance.remaining || Number(burst?.used ?? 0) >= 10) {
        const resetAt = !allowance.remaining ? allowance.resetAt : Number(burst?.first) + 60_000
        throw new Error(
          JSON.stringify({
            error: 'agent_limit_reached',
            limit: !allowance.remaining ? kind : 'actions_per_minute',
            remaining: 0,
            resetAt,
          }),
        )
      }
      this.store.db.prepare('INSERT INTO action_usage VALUES (?,?,?)').run(id, kind, this.now())
      this.store.db.prepare('DELETE FROM action_usage WHERE ts <= ?').run(this.now() - DAY)
    })
  }
}
