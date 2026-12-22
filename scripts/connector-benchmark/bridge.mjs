// Pipe into node --input-type=module - from the installed SDK directory.
// Explicit paths only. Use the installed connector user's trusted configuration.
import { HermesNativeClient } from './dist/hermes-native-client.js'
import { readHermesConnection } from './dist/hermes-pairing.js'
import { readFileSync } from 'node:fs'
const connections = []
for (const path of process.argv.slice(2)) {
  const social = path.endsWith('/hermes-social.json')
  const { profile, python, source, home } = social
    ? JSON.parse(readFileSync(path, 'utf8'))
    : await readHermesConnection(path)
  connections.push({ profile, python, source, home, social })
}
if (!connections.length) throw new Error('Pass at least one connector config path.')
for (let round = 1; round <= 3; round++)
  for (const { profile, python, source, home, social } of connections) {
    const start = performance.now()
    const c = new HermesNativeClient({ python, source, home })
    const check = async () => {
      if (social) return c.probeSocial()
      await c.probe()
      await c.botSession()
    }
    const row = { profile, social, round }
    try {
      await check()
      const cold = performance.now() - start
      const warm = []
      for (let j = 0; j < 3; j++) {
        const t = performance.now()
        await check()
        warm.push(performance.now() - t)
      }
      console.log(JSON.stringify({ ...row, cold, warm }))
    } catch (e) {
      console.log(JSON.stringify({ ...row, error: e.name }))
      process.exitCode = 1
    } finally {
      await c.close()
    }
  }
