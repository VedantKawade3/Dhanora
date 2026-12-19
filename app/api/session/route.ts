import { NextRequest, NextResponse } from 'next/server'
import { checkOrigin, errorResponse, json, requestOrigin, sessionStatus } from '../../../lib/http.mjs'

export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  try {
    return json(await sessionStatus(request))
  } catch (error) {
    return errorResponse(error)
  }
}

export async function POST(request: NextRequest) {
  try {
    checkOrigin(request)
    const input = await request.json().catch(() => null)
    const token = typeof input?.token === 'string' ? input.token : ''
    const session = await sessionStatus(token, input?.adminOnly === true)
    const response = NextResponse.json(session, { headers: { 'Cache-Control': 'private, no-store' } })
    response.cookies.set('dhanora_session', token, {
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
