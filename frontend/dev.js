import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from 'vite'

const python = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'
const api = spawn(existsSync(python) ? python : 'python', [
  '-m', 'uvicorn', 'backend.api:app', '--host', '127.0.0.1', '--port', '8000',
], { stdio: 'inherit', windowsHide: true })

api.on('error', error => {
  console.error('Could not start FastAPI:', error.message)
  process.exit(1)
})
api.on('exit', code => process.exit(code ?? 0))
process.on('exit', () => api.kill())
process.on('SIGINT', () => process.exit(0))
process.on('SIGTERM', () => process.exit(0))

// Wait for FastAPI before the browser starts the initial demo.
const server = await createServer({
  root: 'frontend',
  configLoader: 'native',
  server: { host: '127.0.0.1' },
})
for (let attempt = 0; attempt < 120; attempt++) {
  const response = await fetch('http://127.0.0.1:8000/openapi.json').catch(() => null)
  if (response?.ok && (await response.json()).info.title === 'ResearchFlow') break
  if (attempt === 119) throw new Error('FastAPI did not start on port 8000')
  await wait(250)
}
await server.listen()
server.printUrls()
