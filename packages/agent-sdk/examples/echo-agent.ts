/**
 * The smallest useful heard agent: joins where invited, answers when mentioned.
 *
 *   HEARD_HOMESERVER_URL=https://heard.example HEARD_AGENT_TOKEN=... node examples/echo-agent.ts
 */
import { HeardAgent } from '../src/index.js'

const agent = new HeardAgent({
  homeserverUrl: process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167',
  accessToken: process.env['HEARD_AGENT_TOKEN'] ?? '',
  storageDir: process.env['HEARD_AGENT_STORAGE'] ?? './.heard-agent',
  ownerUserId: process.env['HEARD_AGENT_OWNER'],
  runtimeLabel: process.env['HEARD_AGENT_RUNTIME'] ?? 'example',
})

agent.onMention(async (m) => {
  await agent.sendText(m.roomId, `You said: ${m.body}`)
})

await agent.start()
console.log(`echo agent running as ${agent.userId}`)
