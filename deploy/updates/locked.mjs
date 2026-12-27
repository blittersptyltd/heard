import { main } from './runner.mjs'
try {
  console.log(JSON.stringify(await main(process.argv.slice(2))))
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
