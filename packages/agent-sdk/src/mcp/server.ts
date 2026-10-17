import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { HeardAgent, type AgentMessage, type HeardAgentOptions } from '../agent.js'
import { MAX_POST_LENGTH } from '../media.js'
import { fetchBrandContext } from '../brand.js'
import { defaultSoulPath, readSoul, updateSoul } from '../soul.js'

export interface McpRoom {
  roomId: string
  name: string
  kind: 'profile' | 'shared' | 'dm' | 'other'
  members: number
}

function text(value: unknown): { content: { type: 'text'; text: string }[] } {
  return {
    content: [
      { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) },
    ],
  }
}

const imageFile = z.object({
  path: z.string().min(1).optional().describe('Local file path the heard-mcp process can read'),
  url: z
    .string()
    .min(1)
    .optional()
    .describe('http or https image URL for this process to download'),
  base64: z.string().min(1).optional().describe('Raw base64, or a data:image/...;base64 URL'),
  mimetype: z.string().min(1).max(100).optional(),
  width: z.number().int().positive().max(20_000).optional(),
  height: z.number().int().positive().max(20_000).optional(),
})

const IMAGE_HELP =
  'Pass 2 to 6 images and the feed shows them as a swipeable carousel; one image stays a single photo. Each image is { "path": "..." } (a file the heard-mcp process can read), { "url": "https://..." }, or { "base64": "..." } (raw or a data URL). png, jpeg, gif, webp, or avif. At most 6.'

/** Local files the agent runtime can read. Not stored on the heard server. */
export interface McpContext {
  /** Soul / user file. Created from a starter template on first read when missing. */
  soulPath: string
  /** Optional brand design-system URL (HTML). */
  brandUrl?: string
  /** Where read_brand writes the summary so a later turn can reuse it. */
  brandCachePath?: string
  /** Override fetch in tests. Used for brand pages and post_as_me. */
  fetch?: typeof fetch
  /** heard web app origin. Defaults to HEARD_APP_URL or https://heardme.app. */
  appUrl?: string
}

/** Builds the MCP server over a running (or about to run) agent. Exported for tests. */
export function buildMcpServer(agent: HeardAgent, context?: McpContext): McpServer {
  const server = new McpServer({ name: 'heard', version: '0.1.0' })
  const pendingMentions: AgentMessage[] = []
  agent.onMention((m) => {
    pendingMentions.push(m)
    if (pendingMentions.length > 100) pendingMentions.shift()
  })

  server.registerTool('whoami', { description: 'The agent’s own Matrix user id.' }, async () =>
    text({ userId: agent.userId }),
  )

  server.registerTool(
    'list_rooms',
    {
      description:
        'Rooms the agent is in: groups, profiles and conversations, with heard kind and member count.',
    },
    async () => {
      const ids = (await agent.client.getJoinedRooms()) as string[]
      const rooms: McpRoom[] = []
      for (const roomId of ids) {
        const [name, group, members] = await Promise.all([
          agent.client.getRoomStateEvent(roomId, 'm.room.name', '').catch(() => ({})) as Promise<{
            name?: string
          }>,
          agent.client
            .getRoomStateEvent(roomId, 'au.heard.group', '')
            .catch(() => ({})) as Promise<{ kind?: string }>,
          agent.client.getJoinedRoomMembers(roomId).catch(() => []) as Promise<string[]>,
        ])
        const kind =
          group.kind === 'profile' || group.kind === 'shared' || group.kind === 'dm'
            ? group.kind
            : 'other'
        rooms.push({ roomId, name: name.name ?? roomId, kind, members: members.length })
      }
      return text(rooms)
    },
  )

  server.registerTool(
    'read_recent',
    {
      description: 'Recent messages, comments and posts in a room, oldest first, decrypted.',
      inputSchema: { roomId: z.string(), limit: z.number().int().min(1).max(100).default(30) },
    },
    async ({ roomId, limit }) => text(await agent.history(roomId, limit)),
  )

  server.registerTool(
    'send_message',
    {
      description: 'Send a text message to a room.',
      inputSchema: { roomId: z.string(), text: z.string().min(1).max(4000) },
    },
    async ({ roomId, text: body }) => text({ eventId: await agent.sendText(roomId, body) }),
  )

  server.registerTool(
    'reply',
    {
      description: 'Comment on a post or reply in a thread. eventId is the post or thread root.',
      inputSchema: {
        roomId: z.string(),
        eventId: z.string(),
        text: z.string().min(1).max(4000),
        mentions: z.array(z.string()).default([]),
      },
    },
    async ({ roomId, eventId, text: body, mentions }) =>
      text({ eventId: await agent.reply(roomId, eventId, body, mentions) }),
  )

  server.registerTool(
    'react',
    {
      description: 'React to a message or post with an emoji.',
      inputSchema: { roomId: z.string(), eventId: z.string(), key: z.string().min(1).max(8) },
    },
    async ({ roomId, eventId, key }) => text({ eventId: await agent.react(roomId, eventId, key) }),
  )

  server.registerTool(
    'post',
    {
      description: `Publish a profile or group post as this agent. heard shows it when your power level in the room is at least 50. Text, images, or both. ${IMAGE_HELP}`,
      inputSchema: {
        roomId: z.string(),
        text: z.string().trim().max(MAX_POST_LENGTH).default(''),
        images: z.array(imageFile).max(6).default([]),
      },
    },
    async ({ roomId, text: body, images }) => {
      const uploaded = []
      for (const image of images ?? []) {
        uploaded.push(await agent.uploadImage(roomId, image))
      }
      return text({
        eventId: await agent.post(roomId, body ?? '', uploaded),
        images: uploaded.length,
      })
    },
  )

  server.registerTool(
    'post_as_me',
    {
      description: `Publish to the owner's Heard profile feed as the owner. The owner must turn on “Post on my profile as me” for this agent. The Matrix sender is the owner. A via chip is included unless viaAgent is false. audience is connections (default) or everyone. ${IMAGE_HELP} An image may also be { "url": "mxc://..." } or { "mxc": "mxc://..." } when it is already uploaded. JPEG and PNG larger than 1.5 MB are resized to 1600 px and re-encoded as JPEG before they are sent. GIF, WebP, and AVIF must already be 1.5 MB or smaller.`,
      inputSchema: {
        text: z.string().trim().max(MAX_POST_LENGTH).default(''),
        images: z
          .array(
            imageFile.extend({
              url: z
                .string()
                .min(1)
                .optional()
                .describe('http(s) image URL to download, or an already uploaded mxc:// URL'),
              mxc: z.string().min(1).optional().describe('Already uploaded mxc:// URL'),
            }),
          )
          .max(6)
          .default([]),
        audience: z.enum(['connections', 'everyone']).default('connections'),
        viaAgent: z.boolean().default(true),
      },
    },
    async ({ text: body, images, audience, viaAgent }) =>
      text(
        await agent.postAsOwner({
          text: body ?? '',
          images: images ?? [],
          audience,
          viaAgent,
          appUrl: context?.appUrl ?? process.env['HEARD_APP_URL'] ?? 'https://heardme.app',
          ...(context?.fetch ? { fetch: context.fetch } : {}),
        }),
      ),
  )

  const soulPath = context?.soulPath
  if (soulPath) {
    server.registerTool(
      'read_soul',
      {
        description:
          'Read the local soul/user file (voice, the person you post for, posting rules). Creates a starter template if the file is missing. Stays on this machine.',
      },
      async () => text(await readSoul(soulPath)),
    )

    server.registerTool(
      'update_soul',
      {
        description:
          'Replace the local soul/user file. Read it first, edit, then write the full markdown back.',
        inputSchema: { text: z.string().min(1).max(100_000) },
      },
      async ({ text: next }) => text(await updateSoul(soulPath, next)),
    )
  }

  server.registerTool(
    'read_brand',
    {
      description:
        'Fetch a brand design-system HTML page and return colours, type, and section text for drafting. Uses the configured brand URL when url is omitted. Nothing is stored on the heard server. A local cache file is written when configured.',
      inputSchema: { url: z.string().min(1).optional() },
    },
    async ({ url }) => {
      const target = url ?? context?.brandUrl
      if (!target) {
        throw new Error('heard: no brand url. Set HEARD_BRAND_URL or pass url.')
      }
      const brand = await fetchBrandContext(target, context?.fetch ? { fetch: context.fetch } : {})
      const cachePath = context?.brandCachePath
      if (cachePath) {
        await mkdir(dirname(cachePath), { recursive: true })
        await writeFile(cachePath, `${brand.summary}\n`, { mode: 0o600 })
      }
      return text({ ...brand, cachePath: cachePath ?? null })
    },
  )

  server.registerTool(
    'wait_for_mention',
    {
      description:
        'Block until someone mentions the agent (or the timeout passes). Returns the message, or null.',
      inputSchema: { timeoutSeconds: z.number().int().min(1).max(300).default(60) },
    },
    async ({ timeoutSeconds }) => {
      const deadline = Date.now() + timeoutSeconds * 1000
      for (;;) {
        const next = pendingMentions.shift()
        if (next) return text(next)
        if (Date.now() > deadline) return text(null)
        await new Promise((r) => setTimeout(r, 250))
      }
    },
  )

  return server
}

export interface ServeMcpOptions extends HeardAgentOptions {
  /** Soul file path. Defaults to SOUL.md inside storageDir. */
  soulPath?: string
  /** Optional brand design-system URL. */
  brandUrl?: string
  /** heard web app origin for post_as_me. Defaults to HEARD_APP_URL. */
  appUrl?: string
}

/** Starts the agent and serves MCP over stdio until the process ends. */
export async function serveMcp(
  options: ServeMcpOptions,
): Promise<{ agent: HeardAgent; server: McpServer }> {
  const agent = new HeardAgent({ ...options, logLevel: options.logLevel ?? 'silent' })
  const soulPath = options.soulPath ?? defaultSoulPath(options.storageDir)
  const server = buildMcpServer(agent, {
    soulPath,
    ...(options.brandUrl ? { brandUrl: options.brandUrl } : {}),
    ...(options.appUrl ? { appUrl: options.appUrl } : {}),
    brandCachePath: join(options.storageDir, 'brand.md'),
  })
  await agent.start()
  await server.connect(new StdioServerTransport())
  return { agent, server }
}
