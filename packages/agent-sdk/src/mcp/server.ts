import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { HeardAgent, type AgentMessage, type HeardAgentOptions } from '../agent.js'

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

/** Builds the MCP server over a running (or about to run) agent. Exported for tests. */
export function buildMcpServer(agent: HeardAgent): McpServer {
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
      description: 'Publish a post in a profile or group room where the agent may post.',
      inputSchema: { roomId: z.string(), text: z.string().min(1).max(4000) },
    },
    async ({ roomId, text: body }) => text({ eventId: await agent.post(roomId, body) }),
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

/** Starts the agent and serves MCP over stdio until the process ends. */
export async function serveMcp(
  options: HeardAgentOptions,
): Promise<{ agent: HeardAgent; server: McpServer }> {
  const agent = new HeardAgent({ ...options, logLevel: options.logLevel ?? 'silent' })
  const server = buildMcpServer(agent)
  await agent.start()
  await server.connect(new StdioServerTransport())
  return { agent, server }
}
