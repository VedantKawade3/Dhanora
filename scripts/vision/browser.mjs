import assert from 'node:assert/strict'
import { createHash, X509Certificate } from 'node:crypto'
import { chromium } from 'playwright-core'

export function startBrowser(certificate) {
  const args = []
  if (certificate) {
    // Only the temporary HTTPS key for this sandbox. Leave global TLS settings alone.
    const cert = new X509Certificate(certificate)
    assert.equal(cert.checkIP('127.0.0.1'), '127.0.0.1')
    const spki = cert.publicKey.export({ type: 'spki', format: 'der' })
    args.push('--ignore-certificate-errors-spki-list=' + createHash('sha256').update(spki).digest('base64'))
  }
  return chromium.launch({
    args,
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      !key.startsWith('DHANORA_') && !['DATABASE_URL', 'TEST_DATABASE_URL', 'CRON_SECRET'].includes(key)))
  })
}

// Sign in to Android's temporary shop with a fresh cookie session. A phone-sized
// browser opens each bill explicitly, even when both have the same invoice number.
export async function reopenAndroidBills({ origin, token, certificate, cases }) {
  assert.match(origin, /^https:\/\/127\.0\.0\.1:\d+$/)
  const browser = await startBrowser(certificate)
  try {
    const page = await browser.newPage({ viewport: { width: 393, height: 852 }, reducedMotion: 'reduce' })
    const pending = new Map(cases.map(c => [origin + '/api/v1/invoices/' + c.invoice.id, c]))
    assert.equal(pending.size, 2)
    const uploads = []
    page.on('request', r => {
      if (r.method() === 'POST' && r.url() === origin + '/api/v1/invoices') uploads.push(r.url())
    })
    await page.goto(origin)
    await page.getByLabel('Sandbox session token').fill(token)
    await page.getByRole('button', { name: 'Open workspace' }).click()
    const rows = page.getByRole('button', { name: /Deshmukh Foods/ })
    await rows.nth(1).waitFor()
    assert.equal(await rows.count(), 2)
    const seen = []
    for (let i = 0; i < cases.length; i++) {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'GET' && pending.has(r.url())),
        rows.nth(i).click()
      ])
      assert.equal(response.status(), 200)
      const bill = await response.json()
      const expected = pending.get(response.url())
      assert.deepEqual(bill.invoice, expected.invoice)
      assert.deepEqual(bill.investigation, expected.investigation)
      assert.equal(bill.sandboxPaymentId, null)
      const dialog = page.getByRole('dialog', { name: 'Deshmukh Foods' })
      const trace = expected.investigation.visionTrace
      await dialog.getByText(expected.investigation.model, { exact: true }).waitFor()
      await dialog.getByText('Response ' + (trace.elapsedMs / 1000).toFixed(1) + ' s').waitFor()
      await dialog.getByText('Buyer ref: ' + expected.invoice.purchaseOrderId, { exact: true }).first().waitFor()
      const approve = dialog.getByRole('button', { name: 'Approve payment' })
      if (expected.invoice.reasonCode === 'po_mismatch') {
        await dialog.getByText('Order checks failed, so approval is unavailable.').waitFor()
        assert.equal(await approve.count(), 0)
      } else await approve.waitFor()
      await dialog.getByRole('button', { name: 'Supplier bills' }).click()
      await dialog.waitFor({ state: 'hidden' })
      pending.delete(response.url())
      seen.push(bill.invoice.id)
    }
    assert.equal(pending.size, 0)
    assert.deepEqual(uploads, [])
    console.log('Reopened both Android invoices in a fresh browser session with identical evidence.')
    return seen
  } finally {
    await browser.close()
  }
}
