// Web release channel compatibility with the 0.1.28 core. Replace with the
// shared syncPushRules once the installed core supports message_reaction.
// Keep a single rule reconciler so older DM rules cannot override feedback.
import {
  truncateGraphemes,
  localpart,
  profileOwner,
  heardGroupState,
  isValidPost,
  isGroupChat,
  PUSH_APP_ID,
  PUSH_CONTEXT_TWEAK,
  enablePush as registerPush,
  type PushTarget,
} from '@heard/core'
import {
  ConditionKind,
  EventType,
  Method,
  PushRuleKind,
  type MatrixClient,
  type MatrixEvent,
  type PushRuleAction,
  type PushRuleCondition,
  type Room,
} from '../../../../../packages/core/node_modules/matrix-js-sdk'

import type { PushContext } from '../push-preferences'

// The SDK's action union only permits sound/highlight, although Matrix permits
// custom JSON tweaks. Keep that extension typed at the HTTP boundary.
type ContextAction = { set_tweak: typeof PUSH_CONTEXT_TWEAK; value: PushContext }
interface ClassifiedRule {
  rule_id: string
  conditions: PushRuleCondition[]
  actions: (PushRuleAction | 'notify' | ContextAction)[]
  enabled?: boolean
}

const RULE_PREFIX = 'au.heard.push.v1.'
const RELATION = 'content.m\\.relates_to.'
const PARENT = RELATION + 'm\\.in_reply_to.event_id'
const IGNORE_RELATIONS = ['m.replace', 'm.annotation', 'm.thread', 'au.heard.feedback'] as const
const FIRST_IGNORE = `${RULE_PREFIX}ignore.m.replace`
const LAST_IGNORE = `${RULE_PREFIX}ignore.au.heard.feedback`
const SELF_IGNORE = `${RULE_PREFIX}ignore.self`
const AGENT_RULE = 'au.heard.agent.events'

function sameJson(left: unknown, right: unknown): boolean {
  const ordered = (_key: string, value: unknown): unknown =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value
  return JSON.stringify(left, ordered) === JSON.stringify(right, ordered)
}

function equals(key: string, value: string): PushRuleCondition {
  // Exact equality avoids Matrix glob metacharacters in IDs and reaction keys.
  return { kind: ConditionKind.EventPropertyIs, key, value }
}

function conditionValue(rule: ClassifiedRule, key: string): string | undefined {
  const condition = rule.conditions.find(
    (c) =>
      [ConditionKind.EventPropertyIs, ConditionKind.EventMatch].includes(c.kind) && c.key === key,
  )
  const value = condition?.kind === ConditionKind.EventMatch ? condition.pattern : condition?.value
  return typeof value === 'string' ? value : undefined
}

function loadedEvents(room: Room): MatrixEvent[] {
  return Array.from(
    new Set([
      ...room.getLiveTimeline().getEvents(),
      ...room.getThreads().flatMap((thread) => thread.events),
    ]),
  )
}

function isPost(room: Room, event: MatrixEvent): boolean {
  if (event.status || event.isRedacted() || event.isDecryptionFailure()) return false
  const content = event.getOriginalContent()
  if (content['m.relates_to']?.rel_type) return false
  return (
    isValidPost(room, event) ||
    (heardGroupState(room)?.kind === 'shared' &&
      event.getType() === 'm.room.message' &&
      ['m.text', 'm.image', 'm.video'].includes(content.msgtype ?? ''))
  )
}

function desiredRules(client: MatrixClient, previous: ClassifiedRule[]): ClassifiedRule[] {
  const me = client.getUserId()
  if (!me) throw new Error('heard: push rules require a logged-in client')
  const joined = new Map(
    client
      .getRooms()
      // room_id is supplied via the push evaluator's context, not event JSON.
      // Matrix only supports event_match for that field; refuse glob characters
      // rather than accidentally matching another room.
      .filter((r) => r.getMyMembership() === 'join' && !/[*?]/.test(r.roomId))
      .map((r) => [r.roomId, r]),
  )
  const rules = new Map<string, ClassifiedRule>()
  // An initial sync contains only recent history. Keep server-side rules for
  // older targets; only explicit departures or known-invalid targets remove them.
  for (const rule of previous) {
    if (!/^au\.heard\.push\.v1\.(comment|like)\./.test(rule.rule_id)) continue
    const room = joined.get(conditionValue(rule, 'room_id') ?? '')
    const kind = room && heardGroupState(room)?.kind
    if (room && (kind === 'profile' || kind === 'shared')) {
      const target = room.findEventById(
        conditionValue(rule, PARENT) ?? conditionValue(rule, `${RELATION}event_id`) ?? '',
      )
      if (target && (target.isRedacted() || target.getSender() !== me)) continue
      rules.set(rule.rule_id, rule)
    }
  }
  const add = (room: Room, type: string, context: PushContext, target?: string): void => {
    const conditions: PushRuleCondition[] = [
      { kind: ConditionKind.EventMatch, key: 'room_id', pattern: room.roomId },
      equals('type', type),
    ]
    if (context.kind === 'message_reaction') {
      conditions.push(
        equals(`${RELATION}rel_type`, 'au.heard.feedback'),
        equals(`${RELATION}notify`, isGroupChat(room) ? me : 'dm'),
      )
    }
    if (target) {
      conditions.push(
        ...(context.kind === 'comment' && context.focusEventId
          ? [
              equals(PARENT, target),
              equals(
                `${RELATION}event_id`,
                new URL(context.href, 'https://heard.invalid').searchParams.get('post')!,
              ),
            ]
          : [equals(`${RELATION}event_id`, target)]),
        equals(`${RELATION}rel_type`, context.kind === 'comment' ? 'm.thread' : 'm.annotation'),
      )
      if (context.kind === 'like') conditions.push(equals(`${RELATION}key`, '❤️'))
    }
    const rule_id = `${RULE_PREFIX}${context.kind}.${encodeURIComponent(room.roomId)}.${type}.${encodeURIComponent(target ?? '')}`
    rules.set(rule_id, {
      rule_id,
      conditions,
      actions: ['notify', { set_tweak: PUSH_CONTEXT_TWEAK, value: context }],
    })
  }
  for (const room of joined.values()) {
    const kind = heardGroupState(room)?.kind
    const group = isGroupChat(room)
    if (group || kind === 'dm') {
      const other = group
        ? undefined
        : room.getMembers().find((member) => member.userId !== me && member.membership === 'join')
      const name =
        truncateGraphemes((group ? room.name : other?.rawDisplayName)?.trim() ?? '', 100) ||
        other?.userId
      const href = `/dm/${encodeURIComponent(room.roomId)}`
      for (const type of ['m.room.encrypted', 'm.room.message'])
        add(room, type, { kind: 'dm', href, title: name || 'New message' })
      // One rule per conversation, ahead of the generic feedback exclusion.
      add(room, 'm.room.encrypted', {
        kind: 'message_reaction',
        href,
        title: group || !name ? 'Someone' : name,
      })
      continue
    }
    if (kind !== 'profile' && kind !== 'shared') continue
    const owner = kind === 'profile' ? profileOwner(room) : null
    if (kind === 'profile' && !owner) continue
    const events = loadedEvents(room)
    const roots = new Map(
      events.filter((event) => isPost(room, event)).map((event) => [event.getId(), event]),
    )
    const href = (postId: string): string =>
      `${kind === 'profile' ? `/u/${encodeURIComponent(localpart(owner!))}` : `/g/${encodeURIComponent(room.roomId)}`}?post=${encodeURIComponent(postId)}`
    for (const event of events) {
      const eventId = event.getId()
      if (
        !eventId?.startsWith('$') ||
        event.status ||
        event.isRedacted() ||
        event.getSender() !== me
      )
        continue
      const post = roots.get(eventId)
      if (post) {
        // Profile post ownership is established locally, never inferred by the gateway.
        if (kind === 'profile' && owner !== me) continue
        for (const type of ['m.room.encrypted', 'm.room.message']) {
          add(room, type, { kind: 'comment', href: href(eventId), title: 'New comment' }, eventId)
        }
        add(room, 'm.reaction', { kind: 'like', href: href(eventId), title: 'New like' }, eventId)
      } else if (event.getType() === 'm.room.message') {
        const relation = event.getOriginalContent()['m.relates_to']
        if (relation?.rel_type !== 'm.thread' || !relation.event_id) continue
        const root = roots.get(relation.event_id) ?? room.findEventById(relation.event_id)
        if (!root || !isPost(room, root)) continue
        for (const type of ['m.room.encrypted', 'm.room.message']) {
          add(
            room,
            type,
            {
              kind: 'comment',
              href: href(relation.event_id),
              title: 'New reply',
              focusEventId: eventId,
            },
            eventId,
          )
        }
        add(
          room,
          'm.reaction',
          { kind: 'like', href: href(relation.event_id), title: 'New like', focusEventId: eventId },
          eventId,
        )
      }
    }
  }
  return [...rules.values()]
}

interface PushSyncState {
  pending?: Promise<void>
  dirty: boolean
  rules?: ClassifiedRule[]
  accountData?: MatrixEvent
  pushersMigrated?: boolean
}
const PUSH_SYNCS = new WeakMap<MatrixClient, PushSyncState>()

/**
 * Call after initial Matrix sync and from watchRooms, independently of pusher
 * registration/device preferences. Calls coalesce; unchanged rules cause no
 * writes. Rejections propagate so startup/watch code can log and retry. Failed
 * writes are re-read and retried on the next call, never cached as successful.
 */
export async function syncPushRules(client: MatrixClient): Promise<void> {
  let state = PUSH_SYNCS.get(client)
  if (!state) {
    state = { dirty: false }
    PUSH_SYNCS.set(client, state)
  }
  state.dirty = true
  if (state.pending) return state.pending
  try {
    state.pending = syncPending(client, state)
    await state.pending
  } catch (error) {
    state.rules = undefined
    throw error
  } finally {
    state.pending = undefined
  }
}

async function syncPending(client: MatrixClient, state: PushSyncState): Promise<void> {
  while (state.dirty) {
    state.dirty = false
    if (!state.pushersMigrated) {
      const { pushers } = await client.getPushers()
      for (const pusher of pushers) {
        if (
          pusher.app_id !== PUSH_APP_ID ||
          pusher.kind !== 'http' ||
          pusher.data.format !== 'event_id_only'
        )
          continue
        const data = { ...pusher.data }
        delete data.format
        await client.setPusher({
          kind: pusher.kind,
          app_id: pusher.app_id,
          pushkey: pusher.pushkey,
          app_display_name: pusher.app_display_name,
          device_display_name: pusher.device_display_name,
          lang: pusher.lang,
          profile_tag: pusher.profile_tag,
          enabled: pusher.enabled,
          'org.matrix.msc3881.enabled': pusher['org.matrix.msc3881.enabled'],
          data,
          // Migration must not remove this key from another account.
          append: true,
        })
      }
      // Set only after every update succeeded, so failed migrations retry.
      state.pushersMigrated = true
    }
    const accountData = client.getAccountData(EventType.PushRules)
    if (!state.rules || accountData !== state.accountData) {
      const { global } = await client.getPushRules()
      state.rules = (global.override ?? []).map((rule) => ({
        ...rule,
        conditions: rule.conditions ?? [],
      }))
      state.accountData = accountData
    }
    const existing = state.rules
    const desired = desiredRules(client, existing)
    const put = async (
      rule: ClassifiedRule,
      position?: { before?: string; after?: string },
    ): Promise<void> => {
      const old = existing.find((item) => item.rule_id === rule.rule_id)
      // A user may explicitly disable even one of our generated rules.
      if (old?.enabled === false) return
      const sameConditions = old && sameJson(old.conditions, rule.conditions)
      const sameActions = old && sameJson(old.actions, rule.actions)
      const index = existing.indexOf(old!)
      const before = existing.findIndex((item) => item.rule_id === position?.before)
      const after = existing.findIndex((item) => item.rule_id === position?.after)
      const ordered = (before < 0 || index < before) && (after < 0 || index > after)
      const path = `/pushrules/global/override/${encodeURIComponent(rule.rule_id)}`
      if (!sameConditions || !ordered) {
        await client.http.authedRequest(Method.Put, path, position, {
          conditions: rule.conditions,
          actions: rule.actions,
        })
        if (old) existing.splice(index, 1)
        const at = existing.findIndex(
          (item) => item.rule_id === (position?.before ?? position?.after),
        )
        existing.splice(at < 0 ? 0 : at + (position?.before ? 0 : 1), 0, { ...rule, enabled: true })
      } else if (!sameActions) {
        await client.http.authedRequest(Method.Put, `${path}/actions`, undefined, {
          actions: rule.actions,
        })
        old!.actions = rule.actions
      }
    }
    // The guards must precede DMs but follow specific comment/like matches.
    // Notify without context lets the agent pusher receive otherwise ignored events.
    for (const relation of [...IGNORE_RELATIONS].reverse()) {
      const next = IGNORE_RELATIONS[IGNORE_RELATIONS.indexOf(relation) + 1]
      await put(
        {
          rule_id: `${RULE_PREFIX}ignore.${relation}`,
          conditions: [equals(`${RELATION}rel_type`, relation)],
          actions: ['notify'],
        },
        next
          ? { before: `${RULE_PREFIX}ignore.${next}` }
          : existing.some((rule) => rule.rule_id === AGENT_RULE)
            ? { before: AGENT_RULE }
            : undefined,
      )
    }
    const rootRules = new Set(desired.map((rule) => rule.rule_id))
    // Match a direct answer to my comment before a generic comment on my post.
    for (const rule of desired) {
      const parent = conditionValue(rule, PARENT)
      const root = conditionValue(rule, `${RELATION}event_id`)
      const rootRule =
        parent &&
        root &&
        rule.rule_id.slice(0, -encodeURIComponent(parent).length) + encodeURIComponent(root)
      await put(
        rule,
        rule.rule_id.startsWith(`${RULE_PREFIX}dm.`)
          ? {
              after: LAST_IGNORE,
              ...(existing.some((item) => item.rule_id === AGENT_RULE)
                ? { before: AGENT_RULE }
                : {}),
            }
          : { before: rootRule && rootRules.has(rootRule) ? rootRule : FIRST_IGNORE },
      )
    }
    const keep = new Set(desired.map((rule) => rule.rule_id))
    for (const relation of IGNORE_RELATIONS) keep.add(`${RULE_PREFIX}ignore.${relation}`)
    const senderRules = [client.getUserId()!, ...client.getIgnoredUsers()].map((sender) => ({
      rule_id:
        sender === client.getUserId()
          ? SELF_IGNORE
          : `${RULE_PREFIX}ignore.sender.${encodeURIComponent(sender)}`,
      conditions: [equals('sender', sender)],
      actions: ['notify'] as ClassifiedRule['actions'],
    }))
    const senderIds = new Set(senderRules.map((rule) => rule.rule_id))
    const first = existing.find(
      (rule) => rule.rule_id.startsWith(RULE_PREFIX) && !senderIds.has(rule.rule_id),
    )
    for (const rule of senderRules) {
      await put(rule, first ? { before: first.rule_id } : undefined)
      keep.add(rule.rule_id)
    }
    for (const rule of [...existing]) {
      if (!rule.rule_id.startsWith(RULE_PREFIX) || keep.has(rule.rule_id)) continue
      await client.deletePushRule('global', PushRuleKind.Override, rule.rule_id)
      existing.splice(existing.indexOf(rule), 1)
    }
  }
}

export async function enablePush(client: MatrixClient, target: PushTarget) {
  await registerPush(client, target)
  const state = PUSH_SYNCS.get(client)
  if (state) state.pushersMigrated = false
}
