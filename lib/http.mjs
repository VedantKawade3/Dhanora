import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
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

// Separate administrator, portfolio owner and provisioned shop sessions.
async function credential(token, adminOnly = false) {
  const master = process.env.DHANORA_SANDBOX_TOKEN
  const admin = process.env.DHANORA_ADMIN_TOKEN
  if (admin && (admin.length < 24 || admin === master || admin.startsWith('shop_')))
    throw new ApiError(503, 'invalid_admin_config', 'Set a distinct administrator token of at least 24 characters.')
  if (admin && matches(token, admin)) return { ...demoActor, id: 'administrator', admin: true }
  if (adminOnly) {
    if (!admin) throw new ApiError(503, 'admin_disabled', 'Set DHANORA_ADMIN_TOKEN on the server to enable administration.')
    throw new ApiError(403, 'admin_required', 'An administrator token is required.')
  }
  if (!master || master.length < 24) throw new ApiError(503, 'sandbox_unconfigured', 'Set a sandbox session token of at least 24 characters.')
  if (matches(token, master)) return demoActor
  if (typeof token === 'string' && /^shop_[0-9a-f]{64}$/.test(token)) {
    const ledger = await service()
    return ledger.identify(createHash('sha256').update(token).digest('hex'))
  }
  throw new ApiError(401, 'unauthenticated', 'Check your sandbox session token.')
}

function sessionToken(request) {
  const authorization = request.headers.get('authorization')
  if (authorization !== null) return authorization.startsWith('Bearer ') ? authorization.slice(7) : null
  return request.cookies.get('dhanora_session')?.value
}

export async function authenticate(request, write = false) {
  const token = sessionToken(request)
  const identity = await credential(token)
  if (write && !request.headers.has('authorization')) {
    checkOrigin(request)
    if (!matches(request.headers.get('x-csrf-token'), csrf(token))) throw new ApiError(403, 'csrf', 'Refresh the workspace before submitting.')
  }
  // Original-document links use the query parameter because they open in a new tab.
  const header = request.headers.get('x-dhanora-shop')
  const query = request.nextUrl.searchParams.getAll('shop')
  const merchant = header ?? query[0] ?? identity.merchant
  if (query.length > 1 || (query.length && merchant !== query[0]) || !/^merchant-[a-z0-9-]{1,80}$/.test(merchant) ||
      (identity.shopOnly && merchant !== identity.shopOnly))
    throw new ApiError(403, 'shop_forbidden', 'This shop is not available to this session.')
  return { ...identity, merchant }
}

export async function sessionStatus(request, adminOnly = false) {
  const token = typeof request === 'string' ? request : sessionToken(request)
  const actor = await credential(token, adminOnly)
  return { csrf: csrf(token), admin: !!actor.admin, scoped: !!actor.shopOnly }
}

export function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export function errorResponse(error) {
  if (error instanceof ApiError) return json({ code: error.code, message: error.message, requestId: randomUUID() }, error.status)
  return json({ code: 'server_error', message: 'The sandbox could not complete this request. Retry with the original request key.', requestId: randomUUID() }, 500)
}
