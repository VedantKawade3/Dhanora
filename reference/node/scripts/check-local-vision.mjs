import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { modelSettings } from '../lib/invoice-agent.mjs'
import { demoActor, sandbox } from '../lib/sandbox.mjs'

if (!modelSettings()) throw new Error('Set DHANORA_VISION_MODEL to the installed local vision model.')
const dir = mkdtempSync(join(tmpdir(), 'dhanora-live-vision-'))
const store = sandbox(join(dir, 'test.sqlite'), { extractor: 'agent' })
try {
  const source = readFileSync('scripts/fixtures/alternate-order.pdf')
  const result = await store.upload(demoActor, 'live-vision-order', source, 'application/pdf')
  const { investigation, invoice } = result
  console.log(JSON.stringify({ investigation, status: invoice.status, reason: invoice.reasonCode }, null, 2))
  assert.equal(investigation.visionConsulted, true, 'A local model must respond for this check to pass.')
  assert.ok(investigation.evidence.some(item => item.quote === 'Buyer ref: PO-101'), 'Expected a grounded order reference from the local model.')
  assert.equal(invoice.reasonCode, 'owner_approval_required')
  assert.equal((await store.budget(demoActor)).spentPaise, 0)
} finally {
  store.close()
  rmSync(dir, { recursive: true, force: true })
}
