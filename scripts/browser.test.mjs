import { readFileSync } from 'node:fs'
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
      await paidSheet.getByRole('button', { name: layout === 'phone' ? 'Supplier bills' : 'Close bill' }).click()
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

test('the overview previews held bills on desktop and opens them on demand on a phone', async context => {
  const { origin, token } = await startSandbox(context)
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
    await page.goto(origin)
    await page.getByLabel('Sandbox session token').fill(token)
    await page.getByRole('button', { name: 'Open workspace' }).click()
    await page.getByRole('button', { name: 'Upload bill' }).click()
    await page.locator('input[type=file]').setInputFiles('fixtures/dhanora/shared/samples/05-amount-difference.pdf')
    await page.getByRole('button', { name: 'Submit bill' }).click()
    const receipt = page.getByRole('dialog', { name: 'Sahyog Wholesale' })
    await receipt.waitFor()
    await page.reload()
    await receipt.getByText('₹1,000 above the order total').waitFor()
    assert.equal(await receipt.getAttribute('aria-modal'), 'false')
    assert.equal(await receipt.getByRole('button', { name: 'Approve payment' }).count(), 0)
    await page.getByRole('tab', { name: 'Paid' }).click()
    await receipt.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 360, height: 640 })
    await page.reload()
    const row = page.getByRole('button', { name: /Sahyog Wholesale/ })
    await row.waitFor()
    assert.equal(await receipt.count(), 0)
    await row.click()
    await receipt.waitFor()
    assert.equal(await receipt.getAttribute('aria-modal'), 'true')
    await receipt.getByRole('button', { name: 'Reject bill' }).click({ trial: true })
    await receipt.getByRole('button', { name: 'Supplier bills' }).click()
    await receipt.waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => document.body.scrollWidth), 360)
    await page.getByRole('button', { name: 'Search supplier or bill number' }).click()
    await page.getByRole('searchbox').fill('missing')
    await row.waitFor({ state: 'hidden' })
    await page.getByRole('searchbox').fill('SW-205')
    await row.waitFor()
    await page.getByRole('searchbox').press('Escape')
    const meter = page.getByRole('meter', { name: 'Weekly budget' })
    assert.equal(await meter.getAttribute('aria-valuenow'), '0')
    assert.equal(await meter.locator('.budget-step').count(), 5)
    await page.getByRole('tab', { name: 'All bills' }).press('ArrowRight')
    assert.equal(await page.getByRole('tab', { name: 'Needs review' }).getAttribute('aria-selected'), 'true')
    await row.waitFor()
  } finally {
    await browser.close()
  }
})

async function swipe(session, x, y, dx, dy = 0) {
  const send = (type, touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints })
  await send('touchStart', [{ x, y }])
  for (let step = 1; step <= 6; step++) {
    await send('touchMove', [{ x: x + (dx * step) / 6, y: y + (dy * step) / 6 }])
  }
  await send('touchEnd', [])
}

test('phone and tablet share a swipeable dock that skips Add bill', async context => {
  const { origin, token } = await startSandbox(context)
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  try {
    const page = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 820 } })
    const session = await page.context().newCDPSession(page)
    await page.goto(origin)
    await page.getByLabel('Sandbox session token').fill(token)
    await page.getByRole('button', { name: 'Open workspace' }).click()
    const dock = page.locator('.dock')
    const current = dock.locator('[aria-current="page"]')
    await current.waitFor()
    for (const width of [390, 798]) {
      await page.setViewportSize({ width, height: 820 })
      await page.emulateMedia({ reducedMotion: width === 798 ? 'reduce' : 'no-preference' })
      if (width === 798) {
        await page.reload()
        await current.waitFor()
      }
      const icons = await dock.locator('button svg').evaluateAll(nodes =>
        nodes.map(node => Math.round(node.getBoundingClientRect().top))
      )
      assert.equal(icons.length, 5)
      assert.equal(new Set(icons).size, 1)
      const x = width / 2
      await swipe(session, x, 190, 120)
      await swipe(session, x, 190, -30)
      await swipe(session, x, 260, -100, -140)
      assert.equal(await current.innerText(), 'Overview')
      for (const label of ['Bills', 'Suppliers', 'Budget', 'Budget']) {
        await swipe(session, x, 190, -130)
        await current.and(dock.getByRole('button', { name: label, exact: true })).waitFor({ timeout: 2500 })
        assert.equal(await page.evaluate(() => window.innerWidth), width)
        assert.equal(await page.getByRole('dialog').count(), 0)
      }
      await swipe(session, x, 190, 130)
      await current.and(dock.getByRole('button', { name: 'Suppliers' })).waitFor({ timeout: 2500 })
      await dock.getByRole('button', { name: 'Overview' }).tap()
      await current.and(dock.getByRole('button', { name: 'Overview' })).waitFor({ timeout: 2500 })
      await dock.getByRole('button', { name: 'Add bill' }).tap()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      await swipe(session, x, 190, -130)
      assert.equal(await current.innerText(), 'Overview')
      assert.ok(await dialog.isVisible())
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
    }
    await page.setViewportSize({ width: 1280, height: 820 })
    await swipe(session, 620, 190, -280)
    assert.ok(await dock.isHidden())
    assert.equal(await current.textContent(), 'Overview')
  } finally {
    await browser.close()
  }
})

test('Ask Dhanora reads the same ledger on desktop and phone and supports follow-ups', async context=>{
  const {origin,token}=await startSandbox(context)
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try {
    const page=await browser.newPage({reducedMotion:'reduce'})
    page.setDefaultTimeout(6500)
    await page.goto(origin)
    await page.getByLabel('Sandbox session token').fill(token)
    await page.getByRole('button',{name:'Open workspace'}).click()
    await page.getByRole('button',{name:/Ask Dhanora/}).waitFor()
    const upload=await page.request.post(origin+'/api/v1/invoices',{
      headers:{Authorization:'Bearer '+token,'Idempotency-Key':'changed-payee-chat'},
      multipart:{file:{name:'test.pdf',mimeType:'application/pdf',buffer:readFileSync('fixtures/dhanora/shared/samples/04-changed-payee.pdf')}}
    })
    assert.equal(upload.status(),202)
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:844})
      await page.reload()
      await page.getByRole('button',{name:/Ask Dhanora/}).click()
      const dialog=page.getByRole('dialog',{name:'Ask Dhanora'})
      await dialog.getByText('Which bills need review?').click()
      await dialog.getByText('Why?',{exact:true}).click()
      await dialog.getByText(/destination changed/).last().waitFor()
      await dialog.getByRole('textbox').fill('Can I afford ₹5,000?')
      await dialog.getByRole('button',{name:'Send question'}).click()
      await dialog.getByText(/45,000/).waitFor()
      assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth))
      await dialog.getByRole('button',{name:/Shinde/}).last().click()
      await page.getByRole('dialog',{name:'Shinde Packaging'}).getByText('Agent checks').waitFor()
    }
  } finally {await browser.close()}
})

test('owner switches shops and administrator manages a shop on desktop and phone', { timeout: 60000 }, async context => {
  const { origin, token, adminToken } = await startSandbox(context)
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 880 }, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(8000)
    const click = name => page.getByRole('button', { name, exact: true }).click()
    const active = name => page.locator('.balance-shop').filter({ hasText: name }).waitFor()
    const openPicker = async () => {
      await page.locator('button[aria-expanded][title]').first().click()
      await click('Switch shop')
    }
    const checkSize = async name => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, name)
      if (process.env.DHANORA_SCREENSHOTS) await page.screenshot({ path: process.env.DHANORA_SCREENSHOTS + '/' + name + '.png', fullPage: true })
    }
    await page.goto(origin)
    await page.getByLabel('Sandbox session token').fill(token)
    await click('Open workspace')
    await active('Patil Kirana')
    await openPicker()
    await click('Add shop')
    await page.getByLabel('Shop name').fill('Sagar Stores')
    await page.getByLabel('Weekly limit').fill('32000')
    await click('Create shop')
    await active('Sagar Stores')
    await page.reload()
    await active('Sagar Stores')
    await openPicker()
    await page.getByRole('button', { name: /Patil Kirana.*per week/ }).click()
    await active('Patil Kirana')
    await page.goto(origin + '/admin')
    await page.getByLabel('Administrator token').fill(token)
    await click('Open admin panel')
    await page.getByRole('alert').waitFor()
    await page.getByLabel('Administrator token').fill(adminToken)
    await click('Open admin panel')
    await page.getByRole('button', { name: /Sagar Stores.*left/ }).click()
    await page.getByLabel('Approval above').fill('0')
    await page.getByLabel('Message for web').fill('Call the owner before the evening delivery.')
    await click('Save changes')
    await page.getByRole('status').waitFor()
    await checkSize('admin')
    await page.setViewportSize({ width: 375, height: 812 })
    await checkSize('admin-phone')
    await click('Open shop')
    await active('Sagar Stores')
    await page.getByText('Call the owner before the evening delivery.').waitFor()
    await checkSize('shop-phone')
    await click('Add bill')
    await page.locator('input[type=file]').setInputFiles('fixtures/dhanora/shared/samples/01-grocery.pdf')
    await click('Submit bill')
    await page.getByRole('button', { name: 'Approve payment' }).waitFor()
    await page.goto(origin + '/admin')
    await page.getByRole('button', { name: /Needs review/ }).click()
    await page.locator('.admin-bill').waitFor()
    await checkSize('bills-phone')
    const [download] = await Promise.all([page.waitForEvent('download'), click('Export CSV')])
    assert.match(readFileSync(await download.path(), 'utf8'), /Sagar Stores.*held/)
    await page.locator('.admin-bill').click()
    await page.getByRole('button', { name: 'Approve payment' }).waitFor()
    await page.goto(origin + '/admin')
    await click('Activity')
    await page.getByText(/Updated controls · Sagar Stores/).waitFor()
    await click('Shops')
    await page.getByRole('button', { name: /Sagar Stores.*left/ }).click()
    page.on('dialog', prompt => prompt.accept())
    await click('Issue shop token')
    const issued = await page.locator('.admin-secret code').innerText()
    const staff = await browser.newPage({ viewport: { width: 390, height: 852 } })
    staff.setDefaultTimeout(8000)
    await staff.goto(origin)
    await staff.getByLabel('Sandbox session token').fill(issued)
    await staff.getByRole('button', { name: 'Open workspace' }).click()
    await staff.locator('.balance-shop').filter({ hasText: 'Sagar Stores' }).waitFor()
    await staff.locator('.profile button').first().click()
    await staff.getByRole('button', { name: 'Switch shop' }).click()
    await staff.locator('.shop-choice').waitFor()
    assert.equal(await staff.locator('.shop-choice').count(), 1)
    assert.equal(await staff.getByRole('button', { name: 'Add shop' }).count(), 0)
    await click('Revoke token')
    await page.getByRole('button', { name: 'Issue shop token' }).waitFor()
    await staff.reload()
    await staff.getByLabel('Sandbox session token').waitFor()
    await click('Sign out')
    await page.getByLabel('Administrator token').waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
