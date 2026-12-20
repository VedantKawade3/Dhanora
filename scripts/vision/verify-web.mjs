import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { startSandbox } = await import(pathToFileURL(resolve('scripts/test-server.mjs')))
const { chromium } = createRequire(resolve('package.json'))('playwright-core')

const protocol = process.argv.includes('--protocol')
const model = protocol ? 'Dhanora-Protocol-Fixture' : 'SmolVLM2-2.2B-Instruct'
const callbacks = []
try {
  process.env.DHANORA_VISION_MODEL = model
  process.env.DHANORA_VISION_BASE_URL = 'http://127.0.0.1:11434/v1'
  process.env.DHANORA_EXTERNAL_INFERENCE = '0'
  if (protocol) {
    console.log('Testing browser integration using a fixed protocol response. No model weights loaded.')
    delete process.env.DHANORA_MODEL_KEY
    const fixture = createServer((req, res) => {
      req.resume()
      res.setHeader('Content-Type', 'application/json')
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: model }] }))
      if (req.url === '/v1/chat/completions') return res.end(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: 'PO-101' } }]
      }))
      res.writeHead(404).end()
    })
    await new Promise((resolve, reject) => fixture.on('error', reject).listen(0, '127.0.0.1', resolve))
    callbacks.push(() => fixture.close())
    process.env.DHANORA_VISION_BASE_URL = 'http://127.0.0.1:' + fixture.address().port + '/v1'
  }
  const response = await fetch(process.env.DHANORA_VISION_BASE_URL + '/models', {
    headers: process.env.DHANORA_MODEL_KEY
      ? { authorization: 'Bearer ' + process.env.DHANORA_MODEL_KEY } : {},
    signal: AbortSignal.timeout(5000),
    redirect: 'error'
  }).catch(error => {
    throw new Error('Start the loopback llama-server with the model and projector (see scripts/vision/README.md).', { cause: error })
  })
  assert.ok(response.ok, 'Local model discovery returned HTTP ' + response.status)
  const models = (await response.json()).data
  assert.ok(models.some(m => m.id === model), 'The local server must advertise --alias ' + model)
  const { origin, token } = await startSandbox({ after: (f) => callbacks.push(f) }, { localVision: true })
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
  const upload = await result
  assert.equal(upload.status(), 202)
  const detail = await upload.json()
  const { invoice, investigation } = detail
  console.log(invoice.reasonCode, investigation?.visionOutcome, investigation?.visionReason)
  assert.equal(investigation.model, model)
  assert.equal(investigation.visionConsulted, true)
  assert.equal(investigation.visionOutcome, 'matched')
  assert.equal(investigation.visionReason, 'confirmed')
  assert.ok(investigation.evidence.some(item =>
    item.field === 'purchase order reference' && item.quote === 'Buyer ref: PO-101'
  ))
  assert.equal(invoice.status, 'held')
  assert.equal(invoice.reasonCode, 'owner_approval_required')
  assert.equal(detail.sandboxPaymentId, null)
  const dialog = page.getByRole('dialog', { name: 'Deshmukh Foods' })
  await dialog.getByRole('button', { name: 'Approve payment' }).waitFor()
  await dialog.getByText('Vision matched a printed order reference').waitFor()
  await dialog.getByText(/Buyer ref: PO-101/).first().scrollIntoViewIfNeeded()
  const budget = await (await page.request.get(origin + '/api/v1/budget')).json()
  assert.equal(budget.spentPaise, 0)
  assert.equal(budget.reservedPaise, 0)
  if (!protocol) {
    await page.screenshot({ path: 'vision-web.png' })
    writeFileSync('vision-web.json', JSON.stringify({ invoice, investigation, budget }, null, 2))
  }
  console.log(protocol ? 'Browser protocol test passed' : 'Browser upload with local model passed')
} finally {
  for (const cleanup of callbacks.reverse()) await cleanup()
}
