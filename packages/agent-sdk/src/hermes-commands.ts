import { z } from 'zod'
import { createHash } from 'node:crypto'
import type { LocalStore } from './local-store.js'
import { hermesControlsSchema, type HermesTransport, type HermesControls } from './hermes-client.js'
import type { ControlConfig, ControlMessage, ControlRoom } from './hermes-control.js'

type CommandJob = {
  message: ControlMessage
  state: 'queued' | 'started' | 'finished'
  sessionId?: string
  output?: string
  prompt?: string
}
/** Separate lane: an approval can release a running turn instead of waiting behind it. */
export class HermesCommands {
  private prefix: string
  private nextRefresh = 0
  constructor(
    private store: LocalStore,
    private config: ControlConfig,
    private hermes: HermesTransport,
    private room: ControlRoom,
    private publish: (controls: HermesControls) => Promise<void>,
    private enqueue: (message: ControlMessage) => void,
    private now = Date.now,
    private currentSession = () => config.sessionId,
  ) {
    this.prefix = `hermes_commands:${store.get<string>('hermes_control_namespace') ?? createHash('sha256').update(JSON.stringify(config)).digest('hex')}:`
  }
  accept(message: ControlMessage): boolean {
    if (message.sessionAction !== undefined) return false
    if (message.approval === undefined && !message.body.trimStart().startsWith('/')) return false
    if (
      message.roomId !== this.config.roomId ||
      message.sender !== this.config.ownerUserId ||
      message.ts < this.config.activatedAt ||
      message.body.length > 16000
    )
      return true
    const key = this.prefix + createHash('sha256').update(message.eventId).digest('hex')
    if (this.store.get(key)) return true
    this.store.transaction(() => {
      this.store.set(key, {
        message,
        state: 'queued',
        sessionId: this.currentSession(),
      } satisfies CommandJob)
      this.store.set(this.prefix + 'queue', [
        ...(this.store.get<string[]>(this.prefix + 'queue') ?? []),
        key,
      ])
    })
    return true
  }
  refresh() {
    this.nextRefresh = 0
  }
  async refreshSnapshot(transport = this.hermes) {
    if (this.now() < this.nextRefresh || !transport.controls) return
    if (!(await this.room.authorised())) return
    const session = this.currentSession()
    this.nextRefresh = this.now() + 30_000
    const controls = hermesControlsSchema.parse(await transport.controls(session))
    if ((await this.room.authorised()) && session === this.currentSession())
      await this.publish(controls)
  }
  async tick(refreshWhenIdle = true) {
    const key = this.store.get<string[]>(this.prefix + 'queue')?.[0]
    if (!key) {
      if (refreshWhenIdle) await this.refreshSnapshot()
      return
    }
    if (!(await this.room.authorised())) return
    const job = this.store.get<CommandJob>(key)!
    if (job.state === 'started') {
      job.state = 'finished'
      job.output =
        'Command outcome is uncertain. Check Hermes before trying again; Heard will not repeat it automatically.'
    }
    if (job.state === 'queued') {
      const action = z
        .object({
          sessionId: z.string().min(1).max(500).optional(),
          id: z.string().min(1).max(200),
          generation: z.number().int().nonnegative(),
          choice: z.enum(['once', 'deny']),
        })
        .safeParse(job.message.approval)
      const answer = z
        .object({
          sessionId: z.string().min(1).max(500),
          id: z.string().min(1).max(200),
          generation: z.number().int().nonnegative(),
          answer: z.string().trim().max(16000),
        })
        .safeParse(job.message.approval)
      const commandText =
        job.message.approval !== undefined
          ? action.success
            ? `/approve ${action.data.generation} ${encodeURIComponent(action.data.id)} ${action.data.choice}`
            : '/approve'
          : job.message.body.trim()
      const parts = /^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(commandText)
      job.state = 'started'
      this.store.set(key, job) // Claim before any native mutation; no blind replay after restart.
      try {
        if (
          (job.sessionId && job.sessionId !== this.currentSession()) ||
          (answer.success && answer.data.sessionId !== this.currentSession()) ||
          (action.success &&
            action.data.sessionId &&
            action.data.sessionId !== this.currentSession())
        ) {
          job.output = 'The session changed. Use the controls on the current session.'
        } else if (job.message.imageCount || job.message.unsupportedMedia) {
          job.output = 'Send slash commands without attachments.'
        } else if (answer.success) {
          const controls = this.hermes.controls
            ? hermesControlsSchema.parse(await this.hermes.controls(this.currentSession()))
            : null
          const pending = controls?.questions?.find(
            (p) => p.id === answer.data.id && p.generation === answer.data.generation,
          )
          if (!pending || !this.hermes.answer) {
            job.output = 'This question is no longer available. Check the current request.'
          } else {
            if (!(await this.room.authorised())) return
            await this.hermes.answer(
              this.currentSession(),
              pending.id,
              pending.generation,
              answer.data.answer,
            )
            job.output = answer.data.answer ? 'Answer sent to Hermes.' : 'Question skipped.'
          }
        } else if (!parts || !this.hermes.command || !this.hermes.controls) {
          job.output = 'Slash commands are unavailable on this connector.'
        } else {
          const name = parts[1]!
          const arg = parts[2] ?? ''
          const controls = hermesControlsSchema.parse(
            await this.hermes.controls(this.currentSession()),
          )
          if (!(await this.room.authorised())) return
          if (name === 'approve' || name === 'deny' || name === 'always' || name === 'cancel') {
            const match = /^(\d+) ([^ ]+) (once|deny)$/.exec(arg)
            const pending =
              match &&
              controls.approvals.find(
                (p) =>
                  p.id === decodeURIComponent(match[2]!) &&
                  p.generation === Number(match[1]) &&
                  p.choices.includes(match[3] as 'once' | 'deny'),
              )
            if (name !== 'approve' || !pending || !match || !this.hermes.approve) {
              job.output =
                'Use the buttons on the current approval request. This command did not approve or cancel anything.'
            } else {
              await this.hermes.approve(
                this.currentSession(),
                pending.id,
                pending.generation,
                match[3] as 'once' | 'deny',
              )
              job.output = match[3] === 'once' ? 'Approval sent to Hermes.' : 'Request declined.'
            }
          } else if (!controls.commands.some((c) => c.name === name)) {
            job.output = `/${name} is not supported by this connected Hermes bot. It was not sent to the model.`
            if (name === 'reload-mcp') job.output += ' Manage MCP connections in Hermes.'
          } else {
            const result = await this.hermes.command(this.currentSession(), name, arg)
            if (result.type === 'send' || result.type === 'skill') {
              if (!result.message) throw new Error('invalid_directive')
              job.prompt = result.message
              job.output = `/${name} accepted by Hermes.`
            } else if (result.type === 'prefill' || result.type === 'alias') {
              job.output =
                'This command requires an interactive Hermes client. Open Hermes to continue.'
            } else {
              job.output = result.output?.trim() || `/${name} completed.`
            }
          }
        }
      } catch (error) {
        job.output =
          error instanceof Error && error.message === 'unsupported_command'
            ? 'This Hermes gateway does not support that command. Run it in Hermes directly; it was not sent to the model.'
            : 'Command did not return a confirmed result. Check Hermes before retrying; Heard will not repeat it automatically.'
      }
      job.state = 'finished'
      this.store.set(key, job)
    }
    if (!(await this.room.authorised())) return
    if (job.prompt)
      this.enqueue({
        ...job.message,
        eventId: job.message.eventId,
        body: job.prompt,
        separateRequest: true,
      })
    for (const [index, chunk] of (job.output ?? 'Command finished.')
      .match(/[\s\S]{1,8000}/g)!
      .entries()) {
      if (!(await this.room.authorised())) return
      await this.room.send(chunk, `${key}:result:${index}`)
    }
    await this.room.feedback?.(job.prompt ? 'queued' : 'done', job.message.eventId)
    this.store.transaction(() => {
      this.store.set(key, { state: 'finished' })
      this.store.set(
        this.prefix + 'queue',
        (this.store.get<string[]>(this.prefix + 'queue') ?? []).filter((k) => k !== key),
      )
    })
    this.nextRefresh = 0
  }
}
