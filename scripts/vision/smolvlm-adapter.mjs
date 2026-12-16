// Run from Dhanora web root. Local development only.
// This narrow adapter supports image-based purchase order transcription.
// It has no payment tools. The model never receives OCR text or the expected value.
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'

export const model = 'SmolVLM2-2.2B-Instruct'
const endpoint = 'http://127.0.0.1:11434/v1/chat/completions'
const prompt = 'What is the purchase order reference? Answer with only the reference.'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const hold = { action: 'ask_owner', uncertain: ['purchaseOrderId'] }

// Only accept the generated token when found exactly in one independent
// source line. Never use a substring, fuzzy correction or an OCR-only guess.
export function ground(output, text) {
  const value = output.trim().replace(/[ \t]*-[ \t]*/g, '-')
  if (!/^[A-Za-z0-9][A-Za-z0-9./_-]{1,99}$/.test(value) || !/\d/.test(value)) return hold
  const lines = [
    ...new Set(
      text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    )
  ]
  const matching = lines.filter((line) => line.split(/[\s:：]+/).at(-1) === value && line.length <= 240)
  if (matching.length !== 1) return hold
  const quote = matching[0]
  // Restrict suggestions to explicitly labeled order or buyer references.
  if (!/^(?:buyer|purchase|order|po|customer)\b[^:：]{0,38}[:：]\s*$/i.test(quote.slice(0, -value.length)))
    return hold
  return { action: 'report', evidence: { purchaseOrderId: { value, quote } } }
}
export async function read(image, text) {
  const t0 = performance.now()
  const trimmed = await sharp(image, { limitInputPixels: 4000000 })
    .trim({ threshold: 3 })
    .extend({ top: 22, bottom: 22, left: 22, right: 22, background: 'white' })
    .png()
    .toBuffer()
  const png = await sharp(trimmed)
    .resize({ width: 380, height: 380, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer()
  const messages = [
    {
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png.toString('base64') } },
        { type: 'text', text: prompt }
      ]
    }
  ]
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(28500),
    body: JSON.stringify({ model, temperature: 0, max_tokens: 30, messages })
  })
  if (!res.ok) throw new Error('Inference failed, HTTP ' + res.status)
  const data = await res.json()
  if (data.model !== model || data.choices?.[0]?.finish_reason !== 'stop')
    throw new Error('Incomplete or unexpected response')
  const output = data.choices[0].message.content
  const decision = ground(output, text)
  return {
    model: data.model,
    serverBuild: data.system_fingerprint,
    requestId: data.id,
    sourcePng: hash(image),
    inputPng: hash(png),
    prompt,
    rawGeneration: output,
    usage: data.usage,
    ms: Math.round(performance.now() - t0),
    decision
  }
}

export async function listen(port = 0, onInference = () => {}) {
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || req.headers.origin)
      return res.writeHead(403).end()
    try {
      const chunks = []
      let length = 0
      for await (const chunk of req) {
        if ((length += chunk.length) > 16000000) throw new Error('Too large')
        chunks.push(chunk)
      }
      const request = JSON.parse(Buffer.concat(chunks))
      if (request.model !== model) throw new Error('Unexpected model')
      const [observation, file] = request.messages[1].content
      const { missing, ocr } = JSON.parse(observation.text)
      // Refuse unrelated tasks rather than fabricating results.
      if (!missing.includes('purchaseOrderId')) return res.writeHead(422).end()
      const result = await read(Buffer.from(file.image_url.url.split(',')[1], 'base64'), ocr)
      onInference(result)
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          model,
          choices: [{ message: { role: 'assistant', content: JSON.stringify(result.decision) } }]
        })
      )
    } catch (err) {
      console.error(err.message)
      res.writeHead(502).end()
    }
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok))
  return server
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await listen(11435)
  console.log('SmolVLM order reference adapter listening on 127.0.0.1:11435')
}
