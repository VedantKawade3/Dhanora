import { NextRequest, NextResponse } from 'next/server'
import { ApiError } from '../../../lib/sandbox.mjs'
import { authenticate, checkOrigin, errorResponse, json, matches, requestOrigin, sessionStatus } from '../../../lib/http.mjs'

export const runtime = 'nodejs'

export function GET(request: NextRequest) {
  try {
    authenticate(request)
    return json(sessionStatus())
  } catch (error) {
    return errorResponse(error)
  }
}

export async function POST(request: NextRequest) {
  try {
    checkOrigin(request)
    const input = await request.json().catch(() => null)
    const configured = process.env.DHANORA_SANDBOX_TOKEN
    if (!configured || configured.length < 24) {
      throw new ApiError(503, 'sandbox_unconfigured', 'Set a sandbox session token of at least 24 characters.')
    }
    if (typeof input?.token !== 'string' || !matches(input.token, configured)) {
      throw new ApiError(401, 'unauthenticated', 'Check your sandbox session token.')
    }
    const response = NextResponse.json(sessionStatus(), { headers: { 'Cache-Control': 'private, no-store' } })
    response.cookies.set('dhanora_session', configured, {
      httpOnly: true,
      sameSite: 'strict',
      secure: requestOrigin(request).startsWith('https://'),
      path: '/',
      maxAge: 3600
    })
    return response
  } catch (error) {
    return errorResponse(error)
  }
}

export function DELETE(request: NextRequest) {
  try {
    checkOrigin(request)
    const response = NextResponse.json({ signedOut: true })
    response.cookies.delete('dhanora_session')
    return response
  } catch (error) {
    return errorResponse(error)
  }
}
