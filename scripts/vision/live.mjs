// Both clients use the same two synthetic inputs and the same loopback-only preflight.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fixtureModel } from './protocol.mjs'

const web = fileURLToPath(new URL('../../', import.meta.url))
export const orderPdf = fileURLToPath(new URL('../fixtures/alternate-order.pdf', import.meta.url))

export function changedOrderPng() {
  // Render the same invoice with only the number changed. The resulting PNG
  // contains no PDF text layer. Only the pixels can supply the second answer.
  return execFileSync(process.env.PYTHON || 'python', ['-c', `
from backend.reader import render
from pathlib import Path
import sys
data = Path("scripts/fixtures/alternate-order.pdf").read_bytes()
assert data.count(b"PO-101") == 1
page, _ = render(data.replace(b"PO-101", b"PO-739"), "application/pdf")
page.save(sys.stdout.buffer, "PNG")
`], { cwd: web, maxBuffer: 4_000_000 })
}

export async function localModel() {
  const model = process.env.DHANORA_VISION_MODEL || 'Qwen3-VL-2B-Instruct'
  const url = process.env.DHANORA_VISION_BASE_URL || 'http://127.0.0.1:11434/v1'
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d{1,5}\/v1$/, 'Live verification requires an IPv4 loopback llama-server')
  assert.notEqual(model, fixtureModel)
  const get = async path => {
    const res = await fetch(new URL(path, url), {
      headers: process.env.DHANORA_MODEL_KEY ? { authorization: 'Bearer ' + process.env.DHANORA_MODEL_KEY } : {},
      signal: AbortSignal.timeout(5000), redirect: 'error'
    }).catch(error => {
      throw new Error('Start the loopback vision server or run python scripts/vision/local.py verify.', { cause: error })
    })
    assert.ok(res.ok, 'Local llama-server returned HTTP ' + res.status)
    return res.json()
  }
  const props = await get('/props')
  assert.equal(props.model_alias, model, 'Model name must match --alias')
  assert.equal(props.modalities?.vision, true, 'Load the matching image projector with --mmproj')
  const { data } = await get('/v1/models')
  assert.ok(data.some(item => item.id === model), 'Missing model ' + model)
  console.log('Local vision server', props.build_info, model)
  return { url, model }
}

export function verifyEvidence(cases, model) {
  assert.equal(cases.length, 2)
  const hashes = new Set()
  for (const [index, item] of cases.entries()) {
    const { invoice, investigation, budget } = item
    assert.equal(investigation.model, model)
    assert.equal(investigation.visionConsulted, true)
    assert.equal(investigation.visionOutcome, 'matched')
    assert.equal(investigation.visionReason, 'confirmed')
    assert.equal(investigation.reader, index ? 'ocr' : 'pdf_text')
    assert.equal(invoice.purchaseOrderId, index ? 'PO-739' : 'PO-101')
    const evidence = investigation.evidence.filter(e => e.field === 'purchase order reference')
    assert.deepEqual(evidence.map(e => e.quote), ['Buyer ref: ' + (index ? 'PO-739' : 'PO-101')])
    const trace = investigation.visionTrace
    assert.match(trace.imageSha256, /^[a-f0-9]{64}$/)
    assert.ok(trace.promptTokens > 0 && trace.generatedTokens > 0 && trace.elapsedMs > 0,
      'Live evidence requires token usage from llama-server')
    hashes.add(trace.imageSha256)
    assert.equal(invoice.status, 'held')
    assert.equal(invoice.reasonCode, index ? 'po_mismatch' : 'owner_approval_required')
    if (index) assert.deepEqual(item.approvalAttempt, { status: 422, code: 'po_mismatch' })
    assert.equal(item.sandboxPaymentId, null)
    assert.equal(budget.spentPaise, 0)
    assert.equal(budget.reservedPaise, 0)
    console.log(evidence[0].quote, invoice.reasonCode, trace.generatedTokens, 'generated tokens in', trace.elapsedMs, 'ms')
  }
  assert.equal(hashes.size, 2, 'The two images must differ')
  assert.notEqual(cases[0].invoice.id, cases[1].invoice.id)
}
