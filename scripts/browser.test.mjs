import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { startSandbox } from './test-server.mjs'

const documents = 'fixtures/dhanora/evaluation/documents/'

for (const [layout, width, uploadLabel] of [['desktop', 1440, 'Upload bill'], ['phone', 393, 'Add bill']]) {
  test(layout + ' owner pays a matched bill and rejects a changed account', async context => {
    const { origin, token } = await startSandbox(context)
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
    try {
      const page = await browser.newPage({ viewport: { width, height: 852 }, reducedMotion: 'reduce' })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(origin)
      await page.getByLabel('Sandbox session token').fill(token)
      await page.getByRole('button', { name: 'Open workspace' }).click()
      const upload = async filename => {
        await page.getByRole('button', { name: uploadLabel, exact: true }).click()
        await page.locator('input[type=file]').setInputFiles(documents + filename)
        await page.getByRole('button', { name: 'Submit bill' }).click()
      }
      await upload('E02.pdf')
      const paidSheet = page.getByRole('dialog', { name: 'Sahyadri Dairy' })
      await paidSheet.getByText('Paid', { exact: true }).first().waitFor()
      await paidSheet.getByRole('button', { name: 'Cancel' }).click()
      await upload('E04.pdf')
      const sheet = page.getByRole('dialog', { name: 'Shinde Packaging' })
      await sheet.getByText(/9999/).first().waitFor()
      await sheet.getByText(/4104/).first().waitFor()
      assert.equal(await sheet.getByRole('button', { name: 'Approve payment' }).count(), 0)
      await sheet.getByLabel('Review note (optional)').fill('Called the supplier on the saved number.')
      await sheet.getByRole('button', { name: 'Reject bill' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Reject bill' }).click()
      await sheet.waitFor({ state: 'hidden' })
      await page.reload()
      await page.getByRole('button', { name: uploadLabel, exact: true }).waitFor()
      const api = page.request
      const invoices = await (await api.get(origin + '/api/v1/invoices')).json()
      assert.deepEqual(invoices.items.map(bill => bill.status).sort(), ['paid', 'rejected'])
      const rejected = invoices.items.find(bill => bill.status === 'rejected')
      const detail = await (await api.get(origin + '/api/v1/invoices/' + rejected.id)).json()
      assert.equal(detail.sandboxPaymentId, null)
      assert.ok(detail.audit.some(event => event.code === 'owner_reject' && event.message === 'Called the supplier on the saved number.'))
      const budget = await (await api.get(origin + '/api/v1/budget')).json()
      assert.equal(budget.spentPaise, 1_400_000)
      assert.equal(budget.remainingPaise, 3_600_000)
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  })
}

test('owner answers the investigation on the same bill and sees the new decision', async context => {
  const { origin, token } = await startSandbox(context)
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  try {
    const page = await browser.newPage({ viewport: { width: 393, height: 852 }, reducedMotion: 'reduce' })
    await page.goto(origin)
    await page.getByLabel('Sandbox session token').fill(token)
    await page.getByRole('button', { name: 'Open workspace' }).click()
    await page.getByRole('button', { name: 'Add bill', exact: true }).click()
    await page.locator('input[type=file]').setInputFiles('scripts/fixtures/alternate-order.pdf')
    await page.getByRole('button', { name: 'Submit bill' }).click()
    const sheet = page.getByRole('dialog', { name: 'Deshmukh Foods' })
    await sheet.getByRole('textbox', { name: /What purchase order reference/ }).fill('PO-101')
    await sheet.getByRole('button', { name: 'Check answer' }).click()
    await sheet.getByRole('button', { name: 'Approve payment' }).waitFor()
    const list = await (await page.request.get(origin + '/api/v1/invoices')).json()
    assert.equal(list.items.length, 1)
    assert.equal(list.items[0].reasonCode, 'owner_approval_required')
    const budget = await (await page.request.get(origin + '/api/v1/budget')).json()
    assert.equal(budget.spentPaise, 0)
  } finally { await browser.close() }
})
