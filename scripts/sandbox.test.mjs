import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { demoActor as actor, fixture, sandbox } from '../lib/sandbox.mjs'

const root = 'fixtures/dhanora/shared'
const sample = index => fixture.replayCases[index].files[0]
const bytes = index => readFileSync(join(root, sample(index).path))
const upload = (store, index, key = 'test-upload-' + index) => store.upload(actor, key, bytes(index), sample(index).mediaType)

function database(context, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dhanora-test-'))
  const file = join(dir, 'sandbox.sqlite')
  const stores = []
  context.after(() => {
    for (const item of stores) item.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const open = () => {
    const store = sandbox(file, { extractor: 'fixture', ...options })
    stores.push(store)
    return store
  }
  const store = open()
  store.seedHistory()
  return { store, open }
}

test('uploads all six source documents, preserves private bytes and the previous-week payment', async context => {
  const { store, open } = database(context)
  for (const [index, item] of fixture.replayCases.entries()) {
    const detail = await upload(store, index)
    assert.equal(detail.invoice.status, item.expectedStatus)
    assert.equal(detail.invoice.reasonCode, item.expectedReasonCode)
    assert.deepEqual(store.budget(actor), item.expectedBudgetAfter)
    assert.deepEqual(store.document(actor, detail.invoice.id).bytes, bytes(index))
    if (index === 2) {
      assert.equal(detail.duplicateOfId, fixture.trustedSeed.historicalPaidInvoiceId)
      assert.throws(() => store.document(actor, detail.duplicateOfId), { status: 404, code: 'source_unavailable' })
    }
  }
  const reopened = open()
  assert.equal(reopened.list(actor).items.length, 6)
  assert.equal(reopened.budget(actor).remainingPaise, 1_750_000)
  const page = reopened.list(actor, 2)
  assert.equal(page.items.length, 2)
  assert.notEqual(reopened.list(actor, 2, page.nextCursor).items[0].id, page.items[0].id)
  assert.throws(() => reopened.budget({ ...actor, merchant: 'different-shop' }), { status: 403 })
  assert.throws(() => reopened.detail(actor, 'missing-id'), { status: 404 })
})

test('retries, cross-format duplicates, and overlapping eligible payments preserve one receipt and the limit', async context => {
  const { store, open } = database(context, { mandate: { ...fixture.sandboxMandate, weeklyLimitPaise: 2_000_000 } })
  const other = open()
  const [first, second] = await Promise.all([upload(store, 0), upload(other, 1)])
  assert.deepEqual([first.invoice.status, second.invoice.status].sort(), ['blocked', 'paid'])
  const paid = first.invoice.status === 'paid' ? first : second
  assert.deepEqual(await upload(other, paid === first ? 0 : 1), paid)
  await assert.rejects(() => upload(store, 2, paid === first ? 'test-upload-0' : 'test-upload-1'), { status: 409 })
  if (paid === first) {
    const jpeg = fixture.replayCases[0].files[1]
    const duplicate = await store.upload(actor, 'jpeg-new-request', readFileSync(join(root, jpeg.path)), jpeg.mediaType)
    assert.equal(duplicate.invoice.reasonCode, 'duplicate_invoice')
    assert.equal(duplicate.duplicateOfId, first.invoice.id)
  }
  assert.equal(store.budget(actor).spentPaise, paid.invoice.amountPaise)
  assert.ok(store.budget(actor).remainingPaise >= 0)
})

test('supports authentication boundaries, stable reviews, and independent payee verification', async context => {
  const { store } = database(context)
  const detail = await upload(store, 3)
  const id = detail.invoice.id
  const expectedVersion = detail.invoice.version
  assert.throws(() => store.review({ ...actor, role: 'viewer' }, id, 'review-000', { action: 'reject', expectedVersion }), { status: 403 })
  assert.throws(() => store.review(actor, id, 'review-001', { action: 'approve', expectedVersion }), { status: 422, code: 'payee_changed' })
  const review = { action: 'reject', expectedVersion, note: 'Checked with supplier.' }
  const rejected = store.review(actor, id, 'review-002', review)
  assert.equal(rejected.invoice.status, 'rejected')
  assert.deepEqual(store.review(actor, id, 'review-002', review), rejected)
  assert.throws(() => store.review(actor, id, 'review-003', review), { status: 409, code: 'stale_review' })
  assert.equal(store.budget(actor).spentPaise, 0)
})

test('reconciles the same reserved payment after reopening SQLite', async context => {
  const { store, open } = database(context, { deferPayment: true })
  const pending = await upload(store, 0)
  assert.equal(pending.invoice.reasonCode, 'payment_unconfirmed')
  assert.equal(store.budget(actor).reservedPaise, 1_850_000)
  const reopened = open()
  const confirmed = reopened.detail(actor, pending.invoice.id)
  assert.equal(confirmed.invoice.status, 'paid')
  assert.equal(reopened.budget(actor).reservedPaise, 0)
  assert.equal(reopened.budget(actor).spentPaise, 1_850_000)
  assert.deepEqual(reopened.detail(actor, pending.invoice.id), confirmed)
})

function makePdf(lines) {
  const stream = 'BT /F1 14 Tf 50 735 Td 30 TL\n' + lines.map(line => '(' + line + ') Tj T*').join('\n') + '\nET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + Buffer.byteLength(stream) + ' >>\nstream\n' + stream + '\nendstream'
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(pdf)
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'
    return offset
  })
  const reference = Buffer.byteLength(pdf)
  pdf += 'xref\n0 6\n0000000000 65535 f \n' + offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
  return Buffer.from(pdf + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + reference + '\n%%EOF\n')
}

test('reads a new PDF without its fixture hash and holds a changed destination', async context => {
  const { store } = database(context, { extractor: 'auto' })
  const source = makePdf(['Deshmukh Foods', 'Invoice number: NEW-304', 'Invoice date: 2026-12-07', 'Purchase order: PO-101', 'Payee reference: TEST-DEST-9904', 'Total due: INR 18,500'])
  const detail = await store.upload(actor, 'new-pdf-01', source, 'application/pdf')
  assert.equal(detail.invoice.invoiceNumber, 'NEW-304')
  assert.equal(detail.invoice.amountPaise, 1_850_000)
  assert.equal(detail.invoice.reasonCode, 'payee_changed')
  assert.ok(detail.audit.some(event => event.message === 'Extraction adapter: pdf_text'))
})

test('an eligible bill above a manual threshold can be explicitly approved', async context => {
  const { store } = database(context, { mandate: { ...fixture.sandboxMandate, perPaymentOwnerApprovalAbovePaise: 500_000 } })
  const bill = await upload(store, 0)
  assert.equal(bill.invoice.reasonCode, 'owner_approval_required')
  const result = store.review(actor, bill.invoice.id, 'review-approval', { action: 'approve', expectedVersion: bill.invoice.version })
  assert.equal(result.invoice.status, 'paid')
  assert.equal(store.budget(actor).spentPaise, 1_850_000)
})

test('normalizes Devanagari digits and Hindi text-layer spacing', async context => {
  const { store } = database(context, { extractor: 'document' })
  const source = readFileSync('fixtures/dhanora/evaluation/documents/E02.pdf')
  const detail = await store.upload(actor, 'hindi-pdf-test', source, 'application/pdf')
  assert.equal(detail.invoice.invoiceNumber, 'HD-902')
  assert.equal(detail.invoice.amountPaise, 1_400_000)
  assert.equal(detail.invoice.reasonCode, 'verified')
})
