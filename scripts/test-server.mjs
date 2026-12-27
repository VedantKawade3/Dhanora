import { temporaryPostgres } from './test-database.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'

const python =
  process.env.PYTHON ||
  execFileSync('python', ['-c', 'import sys;print(sys.executable)'], { encoding: 'utf8' }).trim()

export async function startSandbox(context, { localVision = false } = {}) {
  const portProbe = createServer()
  await new Promise((resolve) => portProbe.listen(0, '127.0.0.1', resolve))
  const port = portProbe.address().port
  await new Promise((resolve) => portProbe.close(resolve))
  const origin = 'http://127.0.0.1:' + port
  const temp = mkdtempSync(join(tmpdir(), 'dhanora-http-'))
  const token = randomBytes(24).toString('hex')
  const adminToken = randomBytes(24).toString('hex')
  let server, exited
  context.after(async () => {
    if (server) {
      server.kill()
      await exited
    }
    rmSync(temp, { recursive: true, force: true })
  })
  const databaseUrl = process.env.TEST_DATABASE_URL ? await temporaryPostgres(context) : ''
  server = spawn(python, ['-m', 'uvicorn', 'api.index:app', '--host', '127.0.0.1', '--port', String(port)], {
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      VERCEL: '',
      DHANORA_TEST_DATE: '2026-12-07',
      DHANORA_DB: join(temp, 'db.sqlite'),
      DHANORA_WEB_ORIGIN: origin,
      DHANORA_SANDBOX_TOKEN: token,
      DHANORA_ADMIN_TOKEN: adminToken,
      // Browser and HTTP tests must never inherit a deployment's model endpoint.
      DHANORA_EXTERNAL_INFERENCE: '0',
      DHANORA_CHAT_MODEL: '',
      DHANORA_VISION_MODEL: localVision ? process.env.DHANORA_VISION_MODEL : '',
      DHANORA_VISION_BASE_URL: localVision ? process.env.DHANORA_VISION_BASE_URL : '',
      DHANORA_MODEL_KEY: localVision ? process.env.DHANORA_MODEL_KEY : '',
      DHANORA_DEFER_PAYMENT: '0'
    },
    stdio: ['ignore', 'ignore', 'inherit']
  })
  exited = new Promise((resolve) => server.once('exit', resolve))
  const send = (path, init) => fetch(origin + path, init)
  // Importing the OCR stack can take longer than five seconds on a cold runner.
  // Retry refused connections only. An HTTP error is a real startup failure.
  const ready = AbortSignal.timeout(45_000)
  for (;;) {
    let response
    try {
      response = await send('/', { signal: ready })
    } catch (error) {
      if (ready.aborted || server.exitCode !== null || error.cause?.code !== 'ECONNREFUSED') throw error
      await setTimeout(150)
      continue
    }
    await response.body?.cancel()
    if (!response.ok) throw new Error('Sandbox startup returned HTTP ' + response.status)
    break
  }
  return { origin, token, adminToken, send }
}
