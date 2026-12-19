import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { temporaryPostgres } from './test-database.mjs'
import { demoActor as actor, fixture, postgresSandbox, sandbox } from '../lib/sandbox.mjs'

const root = 'fixtures/dhanora/shared'
const sample = index => fixture.replayCases[index].files[0]
const bytes = index => readFileSync(join(root, sample(index).path))
const upload = (store, index, key = 'test-upload-' + index) => store.upload(actor, key, bytes(index), sample(index).mediaType)

async function database(context, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dhanora-test-'))
  const file = join(dir, 'sandbox.sqlite')
  const stores = []
  context.after(async () => {
    for (const item of stores) await item.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const url = process.env.TEST_DATABASE_URL && await temporaryPostgres(context)
  const settings = { extractor: 'fixture', ...options }
  const open = async () => {
    const store = url ? await postgresSandbox(url, settings) : sandbox(file, settings)
    stores.push(store)
    return store
  }
  const store = await open()
  await store.seedHistory()
  return { store, open }
}

test('uploads all six source documents, preserves private bytes and the previous-week payment', async context => {
  const { store, open } = await database(context)
  for (const [index, item] of fixture.replayCases.entries()) {
    const detail = await upload(store, index)
    assert.equal(detail.invoice.status, item.expectedStatus)
    assert.equal(detail.invoice.reasonCode, item.expectedReasonCode)
    assert.deepEqual(await store.budget(actor), item.expectedBudgetAfter)
    assert.deepEqual((await store.document(actor, detail.invoice.id)).bytes, bytes(index))
    if (index === 2) {
      assert.equal(detail.duplicateOfId, fixture.trustedSeed.historicalPaidInvoiceId)
      await assert.rejects(() => store.document(actor, detail.duplicateOfId), { status: 404, code: 'source_unavailable' })
    }
  }
  const reopened = await open()
  assert.equal((await reopened.list(actor)).items.length, 6)
  assert.equal((await reopened.budget(actor)).remainingPaise, 1_750_000)
  const page = await reopened.list(actor, 2)
  assert.equal(page.items.length, 2)
  assert.notEqual((await reopened.list(actor, 2, page.nextCursor)).items[0].id, page.items[0].id)
  await assert.rejects(() => reopened.budget({ ...actor, merchant: 'different-shop' }), { status: 403 })
  await assert.rejects(() => reopened.detail(actor, 'missing-id'), { status: 404 })
})

test('retries, cross-format duplicates, and overlapping eligible payments preserve one receipt and the limit', async context => {
  const { store, open } = await database(context, { mandate: { ...fixture.sandboxMandate, weeklyLimitPaise: 2_000_000 } })
  const other = await open()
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
  assert.equal((await store.budget(actor)).spentPaise, paid.invoice.amountPaise)
  assert.ok((await store.budget(actor)).remainingPaise >= 0)
})

test('supports authentication boundaries, stable reviews, and independent payee verification', async context => {
  const { store } = await database(context)
  const detail = await upload(store, 3)
  const id = detail.invoice.id
  const expectedVersion = detail.invoice.version
  await assert.rejects(() => store.review({ ...actor, role: 'viewer' }, id, 'review-000', { action: 'reject', expectedVersion }), { status: 403 })
  await assert.rejects(() => store.review(actor, id, 'review-001', { action: 'approve', expectedVersion }), { status: 422, code: 'payee_changed' })
  const review = { action: 'reject', expectedVersion, note: 'Checked with supplier.' }
  const rejected = await store.review(actor, id, 'review-002', review)
  assert.equal(rejected.invoice.status, 'rejected')
  assert.deepEqual(await store.review(actor, id, 'review-002', review), rejected)
  await assert.rejects(() => store.review(actor, id, 'review-003', review), { status: 409, code: 'stale_review' })
  assert.equal((await store.budget(actor)).spentPaise, 0)
})

test('reconciles the same reserved payment after reopening the database', async context => {
  const { store, open } = await database(context, { deferPayment: true })
  const pending = await upload(store, 0)
  assert.equal(pending.invoice.reasonCode, 'payment_unconfirmed')
  assert.equal((await store.budget(actor)).reservedPaise, 1_850_000)
  const reopened = await open()
  const confirmed = await reopened.detail(actor, pending.invoice.id)
  assert.equal(confirmed.invoice.status, 'paid')
  assert.equal((await reopened.budget(actor)).reservedPaise, 0)
  assert.equal((await reopened.budget(actor)).spentPaise, 1_850_000)
  assert.deepEqual(await reopened.detail(actor, pending.invoice.id), confirmed)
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
  const { store } = await database(context, { extractor: 'auto' })
  const source = makePdf(['Deshmukh Foods', 'Invoice number: NEW-304', 'Invoice date: 2026-12-07', 'Purchase order: PO-101', 'Payee reference: TEST-DEST-9904', 'Total due: INR 18,500'])
  const detail = await store.upload(actor, 'new-pdf-01', source, 'application/pdf')
  assert.equal(detail.invoice.invoiceNumber, 'NEW-304')
  assert.equal(detail.invoice.amountPaise, 1_850_000)
  assert.equal(detail.invoice.reasonCode, 'payee_changed')
  assert.ok(detail.audit.some(event => event.message === 'Extraction adapter: pdf_text'))
})

test('an eligible bill above a manual threshold can be explicitly approved', async context => {
  const { store } = await database(context, { mandate: { ...fixture.sandboxMandate, perPaymentOwnerApprovalAbovePaise: 500_000 } })
  const bill = await upload(store, 0)
  assert.equal(bill.invoice.reasonCode, 'owner_approval_required')
  const result = await store.review(actor, bill.invoice.id, 'review-approval', { action: 'approve', expectedVersion: bill.invoice.version })
  assert.equal(result.invoice.status, 'paid')
  assert.equal((await store.budget(actor)).spentPaise, 1_850_000)
})

test('normalizes Devanagari digits and Hindi text-layer spacing', async context => {
  const { store } = await database(context, { extractor: 'document' })
  const source = readFileSync('fixtures/dhanora/evaluation/documents/E02.pdf')
  const detail = await store.upload(actor, 'hindi-pdf-test', source, 'application/pdf')
  assert.equal(detail.invoice.invoiceNumber, 'HD-902')
  assert.equal(detail.invoice.amountPaise, 1_400_000)
  assert.equal(detail.invoice.reasonCode, 'verified')
})

test('owner approvals recheck available funds and permit spending exactly the remaining budget', async context => {
  const { store } = await database(context, {
    mandate: { ...fixture.sandboxMandate, weeklyLimitPaise: 1_850_000, perPaymentOwnerApprovalAbovePaise: 1 }
  })
  const first = await upload(store, 0)
  const second = await upload(store, 1)
  assert.equal(first.invoice.reasonCode, 'owner_approval_required')
  assert.equal(second.invoice.reasonCode, 'owner_approval_required')

  const approve = detail => ({ action: 'approve', expectedVersion: detail.invoice.version })
  const paid = await store.review(actor, first.invoice.id, 'approve-at-limit', approve(first))
  assert.ok(paid.sandboxPaymentId)
  assert.equal((await store.budget(actor)).remainingPaise, 0)
  await assert.rejects(() => store.review(actor, second.invoice.id, 'approve-after-limit', approve(second)),
    { status: 422, code: 'budget_exceeded' })
  const held = await store.detail(actor, second.invoice.id)
  assert.equal(held.invoice.status, 'held')
  assert.equal(held.sandboxPaymentId, null)
  assert.equal((await store.budget(actor)).spentPaise, 1_850_000)
})

test('conflicting payable totals on a new supplier PDF hold the bill without moving the budget', async context => {
  const { store } = await database(context, { extractor: 'document' })
  const source = makePdf(['Deshmukh Foods', 'Invoice number: CHECK-2026-118', 'Invoice date: 2026-12-08',
    'Purchase order: PO-101', 'Payee reference: ' + fixture.trustedSeed.suppliers[0].verifiedDestinationRef,
    'Total payable: INR 18,500', 'Total due: INR 19,500'])
  const detail = await store.upload(actor, 'ambiguous-total-pdf', source, 'application/pdf')
  assert.equal(detail.invoice.status, 'held')
  assert.equal(detail.invoice.reasonCode, 'extraction_uncertain')
  assert.equal(detail.invoice.amountPaise, null)
  assert.equal(detail.sandboxPaymentId, null)
  assert.equal((await store.budget(actor)).remainingPaise, 5_000_000)
})

test('the deskew tool recovers the changed destination case from a tilted image', async context => {
  const { store } = await database(context, { extractor: 'document' })
  const detail = await store.upload(actor, 'tilted-shinde-image', readFileSync('scripts/fixtures/shinde-tilted.jpg'), 'image/jpeg')
  assert.equal(detail.invoice.reasonCode, 'payee_changed')
  assert.equal(detail.submittedDestination, '•••• 9999')
  assert.equal(detail.sandboxPaymentId, null)
  assert.equal((await store.budget(actor)).spentPaise, 0)
})

const differentLayout = () => readFileSync('scripts/fixtures/alternate-order.pdf')

test('a missing order question resumes the same bill and requires separate approval', async context => {
  const { store } = await database(context, { extractor: 'document' })
  const first = await store.upload(actor, 'owner-follow-up', differentLayout(), 'application/pdf')
  assert.equal(first.investigation.answerField, 'purchaseOrderId')
  const id = first.invoice.id
  const answer = { action: 'clarify', expectedVersion: first.invoice.version, note: 'PO-101' }
  const resolved = await store.review(actor, id, 'printed-order', answer)
  assert.deepEqual(await store.review(actor, id, 'printed-order', answer), resolved)
  await assert.rejects(() => store.review(actor, id, 'stale-order', answer), { status: 409 })
  assert.equal(resolved.invoice.reasonCode, 'owner_approval_required')
  assert.equal(resolved.investigation.question, null)
  assert.equal((await store.budget(actor)).spentPaise, 0)
  assert.equal((await store.review(actor, id, 'owner-authorized', { action: 'approve', expectedVersion: resolved.invoice.version })).invoice.status, 'paid')
})

test('loopback vision protocol uses a second OCR observation and grounds a proposed order in the bill', async context => {
  const { createServer } = await import('node:http')
  const calls = []
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    const [observation, image] = body.messages[1].content
    calls.push({ path: request.url, observation: JSON.parse(observation.text), image: image.image_url.url.startsWith('data:image/png;base64,') })
    const answer = calls.length === 1 ? { action: 'read_again' } :
      { action: 'report', evidence: { purchaseOrderId: { value: 'PO-101', quote: 'Buyer ref: PO-101' } } }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  context.after(() => new Promise(resolve => server.close(resolve)))
  const oldModel = process.env.DHANORA_VISION_MODEL, oldUrl = process.env.DHANORA_VISION_BASE_URL
  context.after(() => {
    for (const [name, old] of [['DHANORA_VISION_MODEL', oldModel], ['DHANORA_VISION_BASE_URL', oldUrl]]) {
      if (old === undefined) delete process.env[name]
      else process.env[name] = old
    }
  })
  process.env.DHANORA_VISION_MODEL = 'protocol-test-double'
  process.env.DHANORA_VISION_BASE_URL = 'http://127.0.0.1:' + server.address().port + '/v1'
  const { store } = await database(context, { extractor: 'agent' })
  const bill = await store.upload(actor, 'model-follow-up', differentLayout(), 'application/pdf')
  assert.deepEqual(calls.map(c => c.observation.canRetry), [true, false])
  assert.ok(calls.every(c => c.image && c.path === '/v1/chat/completions'))
  assert.ok(calls[1].observation.ocr.length > calls[0].observation.ocr.length)
  assert.equal(bill.investigation.visionConsulted, true)
  assert.ok(bill.investigation.evidence.some(e => e.quote === 'Buyer ref: PO-101'))
  assert.equal(bill.invoice.reasonCode, 'owner_approval_required')
  assert.equal((await store.budget(actor)).spentPaise, 0)
})

test('unsubstantiated vision text stays unresolved and an owner question stops the tool loop', async () => {
  const { investigate } = await import('../lib/invoice-agent.mjs')
  const initial = { fields: { ...fixture.replayCases[0].extractedFields, purchaseOrderId: null }, text: 'Buyer ref: PO-101' }
  const settings = { model: 'protocol-test-double' }
  for (const action of [
    { action: 'report', evidence: { purchaseOrderId: { value: 'PO-1', quote: 'Buyer ref: PO-101' } } },
    { action: 'report', evidence: { purchaseOrderId: { value: 'PO-101', quote: 'Order: PO-101' } } },
    { action: 'ask_owner', uncertain: ['purchaseOrderId'] }
  ]) {
    let reads = 0
    const result = await investigate({ initial, suppliers: fixture.trustedSeed.suppliers, settings,
      image: async () => Buffer.alloc(0), infer: async () => action, reread: async () => { reads++; return null } })
    assert.equal(result.fields.purchaseOrderId, null)
    assert.equal(result.investigation.evidence.length, 0)
    assert.equal(result.investigation.answerField, 'purchaseOrderId')
    assert.equal(reads, action.action === 'ask_owner' ? 0 : 1)
  }
})

test('approved label memory survives reopening, reads new evidence and never waives approval', async context => {
  const { store,open } = await database(context,{extractor:'document'})
  const add=(repo,key,label='Buyer ref',value='PO-101')=>repo.upload(actor,key,makePdf([
    'Deshmukh Foods','Invoice number: '+key,'Invoice date: 2026-12-07',label+': '+value,
    'Payee reference: TEST-DEST-4101','Total payable: INR 18,500'
  ]),'application/pdf')
  const bill=await add(store,'LEARN-001')
  const id=bill.invoice.id
  const clarified=await store.review(actor,id,'teach-order',{action:'clarify',expectedVersion:bill.invoice.version,note:'PO-101'})
  assert.equal((await add(store,'LEARN-002')).investigation.answerField,'purchaseOrderId')
  await store.review(actor,id,'confirm-order',{action:'approve',expectedVersion:clarified.invoice.version})
  const next=await open()
  const learned=await add(next,'LEARN-003')
  assert.equal(learned.investigation.memory.label,'buyer ref')
  assert.equal(learned.invoice.reasonCode,'owner_approval_required')
  assert.equal(learned.sandboxPaymentId,null)
  const wrong=await add(next,'LEARN-004','Buyer ref','PO-777')
  assert.equal(wrong.invoice.reasonCode,'po_mismatch')
  assert.equal(wrong.investigation.evidence[0].quote,'Buyer ref: PO-777')
  assert.equal((await next.budget(actor)).spentPaise,1850000)
})

test('local image and text inference selects a reread, and risk agent flags the payee', async context=>{
  const {store}=await database(context,{extractor:'auto'})
  const bill=await store.upload(actor,'photo-test',readFileSync('scripts/fixtures/shinde-tilted.jpg'),'image/jpeg')
  assert.equal(bill.investigation.routing.action,'read_again')
  assert.equal(bill.invoice.reasonCode,'payee_changed')
  assert.deepEqual(bill.agents.map(a=>a.agent),['Risk'])
  assert.match(bill.agents[0].message,/Destination/)
  const {features,predict,size}=await import('../lib/page-model.mjs')
  const blank=Buffer.alloc(size*size,255)
  const image=Buffer.from(blank)
  for(let i=0;i<8;i++)image.fill(0,500+i*size*10,600+i*size*10)
  const text='Invoice 101 '.repeat(12)
  assert.equal(predict(features(blank,0,text)),'ask_owner')
  assert.equal(predict(features(image,0,text)),'report')
  assert.equal(predict(features(image,2,text)),'read_again')
})

test('agent handoffs, scoped multilingual follow-ups, affordability and read-only boundary', async context=>{
  const {store}=await database(context)
  const first=await upload(store,0)
  assert.deepEqual(first.agents.map(a=>a.agent),['Risk','Cash flow'])
  const changed=await upload(store,3)
  const before=await store.budget(actor)
  const ask=(message,context)=>store.ask(actor,{message,context})
  const reply=await ask('Which bills need review?')
  assert.deepEqual(reply.context,[changed.invoice.id])
  assert.match((await ask('Why?',reply.context)).answer,/destination changed/)
  assert.match((await ask('Can I afford it?',reply.context)).answer,/25,500/)
  assert.match((await ask('कितना बाकी है?')).answer,/उपलब्ध.*31,500/)
  assert.match((await ask('किती शिल्लक आहे?')).answer,/शिल्लक.*31,500/)
  assert.match((await ask('Can I afford ₹5,000?')).answer,/26,500/)
  assert.match((await ask('Approve the payment')).answer,/cannot/)
  await assert.rejects(ask('x'.repeat(501)),{status:400})
  await assert.rejects(store.ask({...actor,merchant:'other'},{message:'budget'}),{status:403})
  assert.deepEqual(await store.budget(actor),before)
})

test('cash agent warns about competing approvals without reserving held amounts', async context=>{
  const {store}=await database(context,{mandate:{...fixture.sandboxMandate,weeklyLimitPaise:3000000,perPaymentOwnerApprovalAbovePaise:1}})
  const first=await upload(store,0)
  const other=await upload(store,1)
  assert.equal(first.invoice.reasonCode,'owner_approval_required')
  assert.match(other.agents[1].message,/exceed that by ₹2,500/)
  assert.equal((await store.budget(actor)).remainingPaise,3000000)
})

test('a cached shop cannot write after mandate or pause changes, including across restarts', async context => {
  const { store, open } = await database(context, { deferPayment: true })
  const admin = { ...actor, admin: true, id: 'administrator' }
  const old = await store.forShop(actor)
  const settings = (await store.adminDashboard(admin)).shops[0]
  await store.manageShop(admin, 'pause-shop', { ...settings, action: 'save', paused: true })
  await assert.rejects(upload(old, 0), { code: 'shop_changed' })
  const fresh = await open()
  const paused = await fresh.forShop(actor)
  await assert.rejects(upload(paused, 0), { code: 'shop_paused' })
  await fresh.manageShop(admin, 'resume-shop', { ...settings, revision: 1, action: 'save' })
  const active = await store.forShop(actor)
  const pending = await upload(active, 0)
  assert.equal(pending.invoice.status, 'processing')
  const lower = { ...settings, revision: 2, action: 'save', weeklyLimitPaise: 100 }
  await assert.rejects(fresh.manageShop(admin, 'below-limit', lower), { code: 'below_committed' })
  await fresh.manageShop(admin, 'pause-again', { ...settings, revision: 2, action: 'save', paused: true })
  const updated = await fresh.forShop(actor)
  assert.equal((await updated.detail(actor, pending.invoice.id)).invoice.status, 'paid')
  assert.equal((await fresh.adminDashboard(admin)).shops[0].paid, 1_850_000)
})
