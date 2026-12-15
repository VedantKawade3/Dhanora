import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { ApiError, demoActor, postgresSandbox, sandbox } from './sandbox.mjs'

let pending

async function initialize() {
  const url = process.env.DATABASE_URL
  if (!url && process.env.VERCEL === '1') {
    throw new ApiError(503, 'database_unconfigured', 'Set DATABASE_URL for the hosted sandbox.')
  }
  const store = url ? await postgresSandbox(url) : sandbox()
  try {
    await store.seedHistory()
    return store
  } catch (error) {
    await store.close()
    throw error
  }
}

export function service() {
  pending ??= initialize().catch(error => {
    pending = undefined
    throw error
  })
  return pending
}

export function matches(input, expected) {
  if (!input || !expected) return false
  const left = Buffer.from(input)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

const csrf = token => createHmac('sha256', token).update('dhanora-sandbox-write').digest('hex')

export function requestOrigin(request) {
  if (process.env.DHANORA_WEB_ORIGIN) return process.env.DHANORA_WEB_ORIGIN
  const url = new URL(request.url)
  const host = request.headers.get('host')
  return host ? new URL(url.protocol + '//' + host).origin : url.origin
}

export function checkOrigin(request) {
  const origin = request.headers.get('origin')
  if (origin !== requestOrigin(request)) throw new ApiError(403, 'invalid_origin', 'Open the workspace from its configured address.')
}

export function authenticate(request, write = false) {
  const configured = process.env.DHANORA_SANDBOX_TOKEN
  if (!configured || configured.length < 24) throw new ApiError(503, 'sandbox_unconfigured', 'Set a sandbox session token of at least 24 characters.')
  if (matches(request.headers.get('authorization'), 'Bearer ' + configured)) return demoActor
  if (!matches(request.cookies.get('dhanora_session')?.value, configured)) throw new ApiError(401, 'unauthenticated', 'Open a sandbox session first.')
  if (write) {
    checkOrigin(request)
    if (!matches(request.headers.get('x-csrf-token'), csrf(configured))) throw new ApiError(403, 'csrf', 'Refresh the workspace before submitting.')
  }
  return demoActor
}

export function sessionStatus() {
  return { csrf: csrf(process.env.DHANORA_SANDBOX_TOKEN) }
}

export function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export function errorResponse(error) {
  if (error instanceof ApiError) return json({ code: error.code, message: error.message, requestId: randomUUID() }, error.status)
  return json({ code: 'server_error', message: 'The sandbox could not complete this request. Retry with the original request key.', requestId: randomUUID() }, 500)
}
