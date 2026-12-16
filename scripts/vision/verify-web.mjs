import { listen, model } from './smolvlm-adapter.mjs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { startSandbox } = await import(pathToFileURL(resolve('scripts/test-server.mjs')))
const { chromium } = createRequire(resolve('package.json'))('playwright-core')
const calls = []
const srv = await listen(0, (r) => calls.push(r))
const callbacks = []
try {
  process.env.DHANORA_VISION_MODEL = model
  process.env.DHANORA_VISION_BASE_URL = 'http://127.0.0.1:' + srv.address().port + '/v1'
  const { origin, token } = await startSandbox({ after: (f) => callbacks.push(f) })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
  callbacks.push(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1060 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(45000)
  await page.goto(origin)
  await page.getByLabel('Sandbox session token').fill(token)
  await page.getByRole('button', { name: 'Open workspace' }).click()
  await page.getByRole('button', { name: 'Upload bill', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles('scripts/fixtures/alternate-order.pdf')
  const result = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/invoices') && r.request().method() === 'POST'
  )
  await page.getByRole('button', { name: 'Submit bill' }).click()
  const detail = await (await result).json()
  const { invoice, investigation } = detail
  console.log(invoice.reasonCode, investigation?.visionConsulted, investigation?.evidence)
  assert.equal(calls.length, 1)
  assert.equal(investigation.visionConsulted, true)
  assert.equal(invoice.reasonCode, 'owner_approval_required')
  assert.equal(detail.sandboxPaymentId, null)
  const dialog = page.getByRole('dialog', { name: 'Deshmukh Foods' })
  await dialog.getByRole('button', { name: 'Approve payment' }).waitFor()
  await dialog.getByText(/Buyer ref: PO-101/).scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'vision-web.png' })
  const budget = await (await page.request.get(origin + '/api/v1/budget')).json()
  assert.equal(budget.spentPaise, 0)
  assert.equal(budget.reservedPaise, 0)
  writeFileSync('vision-web.json', JSON.stringify({ calls, invoice, investigation, budget }, null, 2))
  console.log('Browser upload passed')
} finally {
  for (const cleanup of callbacks.reverse()) await cleanup()
  srv.close()
}
