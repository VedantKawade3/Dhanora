import { startBrowser } from './browser.mjs'
import { fixtureModel, startProtocolFixture } from './protocol.mjs'
import { changedOrderPng, localModel, orderPdf, verifyEvidence } from './live.mjs'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { startSandbox } from '../test-server.mjs'

const protocol = process.argv.includes('--protocol')
const ownerReview = process.argv.includes('--owner-review')
const output = process.env.DHANORA_PROOF_DIR || '.data/vision-web'
const callbacks = []

// Run this only in a separate disposable shop. The main two-client comparison
// deliberately leaves both cases on hold and verifies a zero balance change.
async function approveOnce(page, origin, dialog, held) {
  const url = origin + '/api/v1/invoices/' + held.invoice.id
  const review = url + '/review'
  const button = { name: 'Approve payment' }
  await dialog.getByRole('button', button).click()
  const confirmation = dialog.getByRole('alertdialog')
  await confirmation.waitFor()
  const balance = async () => (await page.request.get(origin + '/api/v1/budget')).json()
  const before = await balance()
  assert.equal(before.spentPaise, 0)
  assert.equal(before.reservedPaise, 0)
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === review && r.request().method() === 'POST'),
    confirmation.getByRole('button', button).click()
  ])
  assert.equal(response.status(), 200)
  const paid = await response.json()
  assert.equal(paid.invoice.status, 'paid')
  assert.equal(paid.invoice.paidPaise, 1850000)
  assert.match(paid.sandboxPaymentId, /^sandbox-/)
  await dialog.waitFor({ state: 'hidden' })
  // Model a lost response, then a second tab acting on the old version.
  const request = response.request()
  const headers = await request.allHeaders()
  const key = headers['idempotency-key']
  assert.ok(key && headers['x-csrf-token'])
  const repeat = id => page.request.post(review, {
    data: request.postDataJSON(), maxRedirects: 0,
    headers: { Origin: origin, 'X-CSRF-Token': headers['x-csrf-token'], 'Idempotency-Key': id }
  })
  const replay = await repeat(key)
  assert.equal(replay.status(), 200)
  assert.equal((await replay.json()).sandboxPaymentId, paid.sandboxPaymentId)
  const stale = await repeat('stale-review-' + key)
  assert.equal(stale.status(), 409)
  assert.equal((await stale.json()).code, 'stale_review')
  const saved = await (await page.request.get(url)).json()
  assert.equal(saved.invoice.status, 'paid')
  assert.equal(saved.sandboxPaymentId, paid.sandboxPaymentId)
  assert.equal(saved.receipts.length, 1)
  assert.equal(saved.receipts[0].id, paid.sandboxPaymentId)
  assert.equal(saved.receipts[0].paise, 1850000)
  assert.equal(saved.checks.length, 7)
  assert.ok(saved.checks.every(check => check.outcome === 'pass'))
  const after = await balance()
  assert.equal(after.spentPaise, 1850000)
  assert.equal(after.reservedPaise, 0)
  return {
    invoiceId: held.invoice.id, reference: held.invoice.purchaseOrderId,
    initialDecision: held.invoice.reasonCode, spentBeforePaise: before.spentPaise,
    reservedBeforePaise: before.reservedPaise, confirmed: response.status(),
    retry: replay.status(), sameReceipt: true, staleReview: stale.status(),
    receipts: saved.receipts.length, passedChecks: saved.checks.length,
    status: saved.invoice.status, spentPaise: after.spentPaise, reservedPaise: after.reservedPaise,
    model: held.investigation.model, trace: held.investigation.visionTrace
  }
}

try {
  let connection
  if (protocol) {
    console.log('Testing browser integration using a fixed protocol response. No model weights loaded.')
    delete process.env.DHANORA_MODEL_KEY
    const fixture = await startProtocolFixture()
    callbacks.push(fixture.close)
    connection = { ...fixture, model: fixtureModel }
  } else {
    connection = await localModel()
  }
  const { model, url } = connection
  Object.assign(process.env, {
    DHANORA_VISION_MODEL: model, DHANORA_VISION_BASE_URL: url, DHANORA_EXTERNAL_INFERENCE: '0'
  })
  const { origin, token } = await startSandbox({ after: f => callbacks.push(f) }, { localVision: true })
  const browser = await startBrowser()
  callbacks.push(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1060 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(45000)
  await page.goto(origin)
  await page.getByLabel('Sandbox session token').fill(token)
  await page.getByRole('button', { name: 'Open workspace' }).click()

  const cases = [], pictures = []
  const sources = [orderPdf]
  if (!protocol && !ownerReview) sources.push({ name: 'scan.png', mimeType: 'image/png', buffer: changedOrderPng() })
  for (const [index, source] of sources.entries()) {
    if (index) await page.reload()
    await page.getByRole('button', { name: 'Upload bill', exact: true }).click()
    await page.locator('input[type=file]').setInputFiles(source)
    const result = page.waitForResponse(
      r => r.url().endsWith('/api/v1/invoices') && r.request().method() === 'POST', { timeout: 145000 }
    )
    await page.getByRole('button', { name: 'Submit bill' }).click()
    const upload = await result
    assert.equal(upload.status(), 202)
    const { invoice, investigation, sandboxPaymentId } = await upload.json()
    console.log(invoice.reasonCode, investigation?.visionOutcome, investigation?.visionReason)
    const quote = index ? 'Buyer ref: PO-739' : 'Buyer ref: PO-101'
    assert.equal(investigation.model, model)
    assert.equal(investigation.visionConsulted, true)
    assert.equal(investigation.visionOutcome, 'matched')
    assert.equal(investigation.visionReason, 'confirmed')
    assert.ok(investigation.evidence.some(item => item.field === 'purchase order reference' && item.quote === quote))
    assert.equal(invoice.status, 'held')
    assert.equal(invoice.reasonCode, index ? 'po_mismatch' : 'owner_approval_required')
    assert.equal(sandboxPaymentId, null)
    const url = origin + '/api/v1/invoices/' + invoice.id
    let approvalAttempt
    if (index) {
      // A hidden button alone would not protect a payment. Exercise the
      // owner's review endpoint directly in this disposable sandbox.
      const review = await page.request.post(url + '/review', {
        headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': 'vision-mismatch-review' },
        data: { action: 'approve', expectedVersion: invoice.version },
        maxRedirects: 0
      })
      approvalAttempt = { status: review.status(), code: (await review.json()).code }
      assert.deepEqual(approvalAttempt, { status: 422, code: 'po_mismatch' })
    }
    const saved = await (await page.request.get(url)).json()
    assert.deepEqual(saved.invoice, invoice)
    assert.equal(saved.sandboxPaymentId, null)
    assert.deepEqual(saved.investigation, investigation)
    const dialog = page.getByRole('dialog', { name: 'Deshmukh Foods' })
    const approve = dialog.getByRole('button', { name: 'Approve payment' })
    await dialog.getByText('Vision matched a printed order reference').waitFor()
    await dialog.getByText(model, { exact: true }).waitFor()
    if (!index) await approve.waitFor()
    else {
      await dialog.getByText('Order checks failed, so approval is unavailable.').waitFor()
      assert.equal(await approve.count(), 0)
    }
    await dialog.getByText(quote, { exact: true }).first().scrollIntoViewIfNeeded()
    const budget = await (await page.request.get(origin + '/api/v1/budget')).json()
    assert.equal(budget.spentPaise, 0)
    assert.equal(budget.reservedPaise, 0)
    cases.push({ invoice, investigation, sandboxPaymentId, budget, approvalAttempt })
    if (ownerReview) {
      const result = await approveOnce(page, origin, dialog, cases[0])
      console.log('Confirmed one owner payment. The retry reused its receipt and stale approval failed.')
      if (!protocol) {
        mkdirSync(output, { recursive: true })
        writeFileSync(join(output, 'owner-review.json'), JSON.stringify(result, null, 2))
      }
    } else if (!protocol) {
      const seconds = (investigation.visionTrace.elapsedMs / 1000).toFixed(1)
      await dialog.getByText('Response ' + seconds + ' s', { exact: false }).waitFor()
      await page.locator('.toast').waitFor({ state: 'hidden' })
      pictures.push(await dialog.screenshot())
    }
  }
  if (protocol) connection.assertUsed()
  else if (!ownerReview) {
    verifyEvidence(cases, model)
    mkdirSync(output, { recursive: true })
    pictures.forEach((png, index) => writeFileSync(join(output, index ? 'web-scan.png' : 'web-pdf.png'), png))
    writeFileSync(join(output, 'web.json'), JSON.stringify(cases, null, 2))
  }
  console.log(protocol ? 'Browser protocol test passed' : 'Browser uploads with local model passed')
} finally {
  for (const cleanup of callbacks.reverse()) await cleanup()
}
