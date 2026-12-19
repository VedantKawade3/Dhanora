import type { NextRequest } from 'next/server'
import { ApiError, maxBytes } from '../../../../lib/sandbox.mjs'
import { authenticate, errorResponse, json, service } from '../../../../lib/http.mjs'

export const runtime = 'nodejs'

type Context = { params: Promise<{ segments?: string[] }> }

export async function GET(request: NextRequest, context: Context) {
  try {
    const actor = await authenticate(request)
    const { segments = [] } = await context.params
    const ledger = await service()
    if (segments.length === 1 && segments[0] === 'admin') return json(await ledger.adminDashboard(actor))
    if (segments.length === 1 && segments[0] === 'shops') return json(await ledger.shops(actor))
    const store = await ledger.forShop(actor)
    const [route, id, action] = segments
    if (segments.length === 1 && route === 'budget') return json(await store.budget(actor))
    if (segments.length === 1 && route === 'suppliers') return json(await store.suppliers(actor))
    if (route === 'invoices') {
      if (segments.length === 1) {
        const limit = Number(request.nextUrl.searchParams.get('limit') ?? 50)
        return json(await store.list(actor, limit, request.nextUrl.searchParams.get('cursor') ?? ''))
      }
      if (segments.length === 2) return json(await store.detail(actor, id))
      if (segments.length === 3 && action === 'document') {
        const { mime, bytes } = await store.document(actor, id)
        const extension = mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : 'jpg'
        return new Response(new Uint8Array(bytes), {
          headers: {
            'Content-Type': mime,
            'Content-Disposition': `attachment; filename="dhanora-bill.${extension}"`,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, no-store'
          }
        })
      }
    }
    throw new ApiError(404, 'not_found', 'This endpoint does not exist.')
  } catch (error) {
    return errorResponse(error)
  }
}

export async function POST(request: NextRequest, context: Context) {
  try {
    const actor = await authenticate(request, true)
    const { segments = [] } = await context.params
    const key = request.headers.get('idempotency-key')
    const ledger = await service()
    if (segments.length === 1 && ['shops', 'assistant', 'admin'].includes(segments[0])) {
      const reader = request.body?.getReader()
      if (!reader) throw new ApiError(400,'missing_input','Provide a JSON body.')
      const parts: Uint8Array[] = []
      let length = 0
      while (true) {
        const {value,done} = await reader.read()
        if (done) break
        length += value.length
        if (length > 8192) {
          await reader.cancel()
          throw new ApiError(413,'question_too_large','Shorten this request.')
        }
        parts.push(value)
      }
      const input = await new Response(Buffer.concat(parts)).json().catch(() => null)
      if (segments[0] === 'admin') return json(await ledger.manageShop(actor, key, input))
      if (segments[0] === 'shops') return json(await ledger.createShop(actor, key, input), 201)
      return json(await (await ledger.forShop(actor)).ask(actor, input))
    }
    const store = await ledger.forShop(actor)
    if (segments.length === 1 && segments[0] === 'invoices') {
      if (Number(request.headers.get('content-length') ?? 0) > maxBytes + 65536) {
        throw new ApiError(413, 'file_too_large', 'Choose a file up to 10 MiB.')
      }
      if (!request.headers.get('content-type')?.startsWith('multipart/form-data')) {
        throw new ApiError(415, 'unsupported_media_type', 'Send a multipart PDF, JPEG or PNG.')
      }
      const reader = request.body?.getReader()
      if (!reader) throw new ApiError(400, 'missing_file', 'Choose one bill file.')
      const chunks: Uint8Array[] = []
      let length = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        length += value.byteLength
        if (length > maxBytes + 65536) {
          await reader.cancel()
          throw new ApiError(413, 'file_too_large', 'Choose a file up to 10 MiB.')
        }
        chunks.push(value)
      }
      const body = new Uint8Array(Buffer.concat(chunks))
      const form = await new Response(body, { headers: { 'Content-Type': request.headers.get('content-type')! } })
        .formData().catch(() => null)
      const file = form?.get('file')
      if (!(file instanceof File) || form?.getAll('file').length !== 1) {
        throw new ApiError(400, 'missing_file', 'Choose one bill file.')
      }
      if (file.size > maxBytes) throw new ApiError(413, 'file_too_large', 'Choose a file up to 10 MiB.')
      return json(await store.upload(actor, key, Buffer.from(await file.arrayBuffer()), file.type), 202)
    }
    if (segments.length === 3 && segments[0] === 'invoices' && segments[2] === 'review') {
      return json(await store.review(actor, segments[1], key, await request.json().catch(() => null)))
    }
    throw new ApiError(404, 'not_found', 'This endpoint does not exist.')
  } catch (error) {
    return errorResponse(error)
  }
}
